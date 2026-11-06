// The bytes of each PDF, in IndexedDB, under the SHA-256 of the bytes.
//
// WHY outside Yjs (Q-A 2.4): a Yjs document never shrinks, and PDF files are
// large. Two files with the same bytes share one entry. The bytes never
// change: x-pdf keeps the ink apart from the PDF.

const DB_NAME = "x-pdf-files"
const STORE = "pdfs"

let dbPromise: Promise<IDBDatabase> | null = null

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error("IndexedDB request failed."))
  })
}

function openDb(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, 1)
      request.onupgradeneeded = () => request.result.createObjectStore(STORE)
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error ?? new Error("Could not open the PDF storage."))
    })
    dbPromise.catch(() => (dbPromise = null))
  }
  return dbPromise
}

async function withStore<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb()
  const transaction = db.transaction(STORE, mode)
  const result = requestResult(run(transaction.objectStore(STORE)))
  await new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error ?? new Error("IndexedDB transaction failed."))
    transaction.onabort = () => reject(transaction.error ?? new Error("IndexedDB transaction stopped. The storage can be full."))
  })
  return result
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>)
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("")
}

export async function hasPdfBytes(sha256: string): Promise<boolean> {
  return (await withStore("readonly", (store) => store.count(sha256))) > 0
}

export async function putPdfBytes(sha256: string, bytes: Uint8Array): Promise<void> {
  await withStore("readwrite", (store) => store.put(bytes, sha256))
}

export async function getPdfBytes(sha256: string): Promise<Uint8Array | null> {
  const value: unknown = await withStore("readonly", (store) => store.get(sha256))
  if (value instanceof Uint8Array) return value
  if (value instanceof ArrayBuffer) return new Uint8Array(value)
  return null
}

export async function deletePdfBytes(sha256: string): Promise<void> {
  await withStore("readwrite", (store) => store.delete(sha256))
}

// The SHA-256 of every PDF on this device.
export async function listPdfKeys(): Promise<string[]> {
  const keys = await withStore("readonly", (store) => store.getAllKeys())
  return keys.filter((key): key is string => typeof key === "string")
}
