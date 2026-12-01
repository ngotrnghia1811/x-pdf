import type { ContentStore } from "./content-index"
import { readPlan, type FilePlan } from "./page-plan"
import { readRecord, type TextRecord } from "./text-record"

// The stored text and plans of the content search, in IndexedDB (unit 4.13, Q-A 2:18.3 line 3).
//
// - WHY a database of its own and never `x-pdf-files`: the cleanup of the PDF bytes deletes
//   each key that the library does not name (docs/manual.md, Diagrams). A text record under a PDF key
//   would go in the next sweep.
// - WHY it does not sync: each device reads its own PDFs. A loss of this database loses
//   nothing, because x-pdf reads the text again.
// - Two stores. `texts` holds one record for each PDF, keyed by its SHA-256. `plans` holds
//   one plan for each file, keyed by the file id.
// - The values are plain objects. WebKit stores them without a Blob.

export const CONTENT_DB = "x-pdf-content-text"
export const TEXTS = "texts"
export const PLANS = "plans"

let dbPromise: Promise<IDBDatabase> | null = null

function openDb(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(CONTENT_DB, 1)
      request.onupgradeneeded = () => {
        request.result.createObjectStore(TEXTS)
        request.result.createObjectStore(PLANS)
      }
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error ?? new Error("Could not open the text storage."))
    })
    dbPromise.catch(() => (dbPromise = null))
  }
  return dbPromise
}

async function run<T>(name: string, mode: IDBTransactionMode, make: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(name, mode)
    const request = make(transaction.objectStore(name))
    transaction.oncomplete = () => resolve(request.result)
    transaction.onerror = () => reject(transaction.error ?? new Error("IndexedDB transaction failed."))
    transaction.onabort = () => reject(transaction.error ?? new Error("IndexedDB transaction stopped."))
  })
}

export const contentStore: ContentStore = {
  async allTexts(): Promise<TextRecord[]> {
    const values: unknown[] = await run(TEXTS, "readonly", (store) => store.getAll())
    // WHY the filter: a record of another version counts as not read, so x-pdf reads it again.
    return values.flatMap((value) => readRecord(value) ?? [])
  },
  async putText(record: TextRecord): Promise<void> {
    await run(TEXTS, "readwrite", (store) => store.put(record, record.sha))
  },
  async deleteText(sha: string): Promise<void> {
    await run(TEXTS, "readwrite", (store) => store.delete(sha))
  },
  async allPlans(): Promise<FilePlan[]> {
    const values: unknown[] = await run(PLANS, "readonly", (store) => store.getAll())
    return values.flatMap((value) => readPlan(value) ?? [])
  },
  async putPlan(plan: FilePlan): Promise<void> {
    await run(PLANS, "readwrite", (store) => store.put(plan, plan.fileId))
  },
  async deletePlan(fileId: string): Promise<void> {
    await run(PLANS, "readwrite", (store) => store.delete(fileId))
  },
}
