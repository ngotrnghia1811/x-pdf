import type { OutboxStore, QueuedReport } from "./issue-queue"

// The reports that wait on this device, in IndexedDB "x-pdf-issues" (Q-A 2:10.3 line 5).
//
// WHY a database apart from the others: the sweep of the PDF store deletes the
// keys that no PDF names. A report is no PDF.

const DB_NAME = "x-pdf-issues"
const OUTBOX = "outbox"

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error("IndexedDB request failed."))
  })
}

export class IssueStore implements OutboxStore {
  private db: Promise<IDBDatabase> | null = null

  private open(): Promise<IDBDatabase> {
    if (!this.db) {
      this.db = new Promise((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, 1)
        request.onupgradeneeded = () => request.result.createObjectStore(OUTBOX, { keyPath: "id" })
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error ?? new Error("Could not open the report storage."))
      })
      this.db.catch(() => (this.db = null))
    }
    return this.db
  }

  private async use<T>(mode: IDBTransactionMode, run: (objects: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const db = await this.open()
    const transaction = db.transaction(OUTBOX, mode)
    const result = requestResult(run(transaction.objectStore(OUTBOX)))
    // WHY wait for the transaction: a write counts as stored only after it completed.
    await new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(transaction.error ?? new Error("IndexedDB transaction failed."))
      transaction.onabort = () => reject(transaction.error ?? new Error("IndexedDB transaction stopped. The storage can be full."))
    })
    return result
  }

  async put(report: QueuedReport): Promise<void> {
    await this.use("readwrite", (objects) => objects.put(report))
  }

  async remove(id: string): Promise<void> {
    await this.use("readwrite", (objects) => objects.delete(id))
  }

  async all(): Promise<QueuedReport[]> {
    const reports = await this.use<QueuedReport[]>("readonly", (objects) => objects.getAll())
    return reports.sort((a, b) => a.id.localeCompare(b.id))
  }
}
