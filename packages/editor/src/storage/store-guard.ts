import * as idb from "lib0/indexeddb"
import * as Y from "yjs"
import type { IndexeddbPersistence } from "y-indexeddb"
import { errorName, WriteGuard } from "./write-guard"

// Puts the retry rule of write-guard.ts around one y-indexeddb store
// (unit 4.10 line 0, Q-A 2:8.2). The library stays as it is. It still writes
// each update. This code only watches the transactions and writes the full
// state again when one fails.

// What the guard needs from the page. A test gives its own.
export interface PageEnv {
  visible(): boolean
  setTimer(run: () => void, ms: number): () => void
  // Calls `shown` when the page shows and `hidden` when it goes to the background.
  // Returns the function that removes the listeners.
  listen(shown: () => void, hidden: () => void): () => void
}

export const browserEnv: PageEnv = {
  visible: () => document.visibilityState !== "hidden",
  setTimer(run, ms) {
    const id = window.setTimeout(run, ms)
    return () => window.clearTimeout(id)
  },
  listen(shown, hidden) {
    const onVisibility = (): void => (document.visibilityState === "hidden" ? hidden() : shown())
    document.addEventListener("visibilitychange", onVisibility)
    window.addEventListener("pageshow", shown)
    window.addEventListener("pagehide", hidden)
    return () => {
      document.removeEventListener("visibilitychange", onVisibility)
      window.removeEventListener("pageshow", shown)
      window.removeEventListener("pagehide", hidden)
    }
  },
}

// The two stores that y-indexeddb makes. The retry opens its own connection, so a
// connection that the browser closed cannot stop it.
function openFresh(name: string): Promise<IDBDatabase> {
  return idb.openDB(name, (created) => idb.createStores(created, [["updates", { autoIncrement: true }], ["custom"]]))
}

async function writeState(name: string, doc: Y.Doc): Promise<void> {
  // WHY first: an update that comes while the database opens is part of this state.
  const state = Y.encodeStateAsUpdate(doc)
  const db = await openFresh(name)
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(["updates"], "readwrite")
      transaction.oncomplete = () => resolve()
      transaction.onabort = () => reject(transaction.error ?? new DOMException("The write was stopped.", "AbortError"))
      transaction.objectStore("updates").add(state)
    })
  } finally {
    db.close()
  }
}

// Tells `failed` about each transaction of this connection that stops.
function watch(db: IDBDatabase, failed: (error: string) => void): void {
  const open = db.transaction.bind(db)
  db.transaction = ((...args: Parameters<IDBDatabase["transaction"]>): IDBTransaction => {
    let transaction: IDBTransaction
    try {
      transaction = open(...args)
    } catch (error) {
      failed(errorName(error))
      throw error
    }
    transaction.addEventListener("abort", () => failed(transaction.error?.name ?? "AbortError"))
    return transaction
  }) as IDBDatabase["transaction"]
}

export interface StoreGuard {
  readonly dirty: boolean
  // Tries to write what is missing and waits at most `ms`. True when the store is clean.
  settle(ms: number): Promise<boolean>
  // Calls `release` when the store is clean. At once, when it is clean now.
  afterClean(release: () => void): void
  // Stops the listeners and the timer.
  stop(): void
}

export function guardStore(persistence: IndexeddbPersistence, doc: Y.Doc, log: (text: string) => void, env: PageEnv = browserEnv): StoreGuard {
  const name = persistence.name
  let stopped = false
  const guard = new WriteGuard({ name, visible: () => env.visible(), writeState: () => writeState(name, doc), log, setTimer: (run, ms) => env.setTimer(run, ms) })
  // WHY an accessor: the library sets `db` when its connection opens, before it reads
  // anything. This way the first transaction is also watched.
  let current = persistence.db
  Object.defineProperty(persistence, "db", {
    configurable: true,
    get: () => current,
    set: (db: IDBDatabase | null) => {
      current = db
      if (db) watch(db, (error) => !stopped && guard.failed(error))
    },
  })
  const unlisten = env.listen(
    () => guard.shown(),
    () => guard.hidden(),
  )
  return {
    get dirty() {
      return guard.dirty
    },
    async settle(ms) {
      if (!guard.dirty) return true
      let cancel = (): void => {}
      const late = new Promise<boolean>((resolve) => {
        cancel = env.setTimer(() => resolve(false), ms)
      })
      const clean = await Promise.race([guard.flush(), late])
      cancel()
      return clean
    },
    afterClean: (release) => guard.whenClean(release),
    stop() {
      stopped = true
      unlisten()
      guard.stop()
    },
  }
}
