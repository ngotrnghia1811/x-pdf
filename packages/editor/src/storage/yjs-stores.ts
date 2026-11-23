import { IndexeddbPersistence, clearDocument } from "y-indexeddb"
import * as Y from "yjs"
import { browserEnv, guardStore, type PageEnv } from "./store-guard"

// The Yjs documents on this device, kept in IndexedDB by y-indexeddb.
// y-indexeddb joins its updates into one when the store grows (500 updates),
// so the store stays small (the same as x-editor replicate-room.ts).

export const LIBRARY_DB = "x-pdf-library"
export const inkDbName = (fileId: string): string => `x-pdf-ink-${fileId}`

export interface StoredDoc {
  doc: Y.Doc
  close(): Promise<void>
}

// The line for a refused write and for each retry (unit 4.10 line 0). main.ts
// sets it to the client log.
let storeLog: (text: string) => void = () => {}
export function setStoreLog(log: (text: string) => void): void {
  storeLog = log
}

// WHY a limit: a close must not wait for a browser that never answers.
export const CLOSE_WAIT_MS = 2000

// `page` and `log` are for a test. The app uses the real page and the client log.
export async function openStoredDoc(name: string, page: { env?: PageEnv; log?: (text: string) => void } = {}): Promise<StoredDoc> {
  const doc = new Y.Doc()
  const persistence = new IndexeddbPersistence(name, doc)
  // WHY: the browser can refuse a write of y-indexeddb, for example while the page goes
  // to the background (iPad mini 5, Q-A 2:8.2). The guard keeps the document in memory
  // and writes its full state again until a write works.
  const guard = guardStore(persistence, doc, page.log ?? ((text) => storeLog(text)), page.env ?? browserEnv)
  await persistence.whenSynced
  const release = async (): Promise<void> => {
    guard.stop()
    await persistence.destroy()
    doc.destroy()
  }
  return {
    doc,
    async close() {
      if (await guard.settle(CLOSE_WAIT_MS)) return release()
      // WHY keep the document: an update is only in memory. The document stays
      // open and writes again, then it closes.
      guard.afterClean(() => void release())
    },
  }
}

export async function deleteInkDoc(fileId: string): Promise<void> {
  await clearDocument(inkDbName(fileId))
}

// The file ids of the ink stores on this device.
// WHY a guard: an old browser has no indexedDB.databases(). Then the local
// cleanup keeps every ink store, which loses nothing.
export async function listInkIds(): Promise<string[]> {
  if (typeof indexedDB.databases !== "function") return []
  const prefix = inkDbName("")
  return (await indexedDB.databases()).map((info) => info.name ?? "").filter((name) => name.startsWith(prefix)).map((name) => name.slice(prefix.length))
}
