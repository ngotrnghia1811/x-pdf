import { IndexeddbPersistence, clearDocument } from "y-indexeddb"
import * as Y from "yjs"

// The Yjs documents on this device, kept in IndexedDB by y-indexeddb.
// y-indexeddb joins its updates into one when the store grows (500 updates),
// so the store stays small (the same as x-editor replicate-room.ts).

export const LIBRARY_DB = "x-pdf-library"
export const inkDbName = (fileId: string): string => `x-pdf-ink-${fileId}`

export interface StoredDoc {
  doc: Y.Doc
  close(): Promise<void>
}

export async function openStoredDoc(name: string): Promise<StoredDoc> {
  const doc = new Y.Doc()
  const persistence = new IndexeddbPersistence(name, doc)
  await persistence.whenSynced
  return {
    doc,
    async close() {
      await persistence.destroy()
      doc.destroy()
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
