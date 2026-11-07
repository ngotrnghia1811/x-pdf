// The first-page pictures of the file list (Q-A 8.4 line 6), in IndexedDB
// under the SHA-256 of the PDF bytes.
//
// WHY a database of its own: the pictures do not sync, and each device can
// make them again at any time. A loss of this database loses nothing.
//
// WHY bytes and not a Blob: WebKit refuses a Blob in IndexedDB in some
// storage modes (for example a private window). The PDF bytes use the same
// form (pdf-bytes.ts).

const DB_NAME = "x-pdf-thumbs"
const STORE = "thumbs"

let dbPromise: Promise<IDBDatabase> | null = null

function openDb(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, 1)
      request.onupgradeneeded = () => request.result.createObjectStore(STORE)
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error ?? new Error("Could not open the picture storage."))
    })
    dbPromise.catch(() => (dbPromise = null))
  }
  return dbPromise
}

async function run<T>(mode: IDBTransactionMode, make: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE, mode)
    const request = make(transaction.objectStore(STORE))
    transaction.oncomplete = () => resolve(request.result)
    transaction.onerror = () => reject(transaction.error ?? new Error("IndexedDB transaction failed."))
    transaction.onabort = () => reject(transaction.error ?? new Error("IndexedDB transaction stopped."))
  })
}

const PICTURE_TYPE = "image/jpeg"

export async function getThumb(sha256: string): Promise<Blob | null> {
  const value: unknown = await run("readonly", (store) => store.get(sha256))
  return value instanceof ArrayBuffer ? new Blob([value], { type: PICTURE_TYPE }) : null
}

export async function putThumb(sha256: string, picture: Blob): Promise<void> {
  const bytes = await picture.arrayBuffer()
  await run("readwrite", (store) => store.put(bytes, sha256))
}

export async function deleteThumb(sha256: string): Promise<void> {
  await run("readwrite", (store) => store.delete(sha256))
}
