import type { Draft } from "./save-state"

// The diagrams on this device, in IndexedDB "x-pdf-diagrams".
//
// - scenes: the text of each scene as bytes, under its SHA-256. Every diagram
//   has a copy here, so you can view it with no Wi-Fi (Q-A 2:1.5 line 5).
// - pictures: the PNG of a save that waits for the hub, under its SHA-256.
// - drafts: the unsaved edit of each diagram, under the key of the diagram.
//
// WHY a database apart from "x-pdf-files": the sweep of HubSync deletes every
// key of that database that no PDF of the library names. A scene is no PDF.

const DB_NAME = "x-pdf-diagrams"
const SCENES = "scenes"
const PICTURES = "pictures"
const DRAFTS = "drafts"

type StoreName = typeof SCENES | typeof PICTURES | typeof DRAFTS

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error("IndexedDB request failed."))
  })
}

function bytesOf(value: unknown): Uint8Array | null {
  if (value instanceof Uint8Array) return value
  if (value instanceof ArrayBuffer) return new Uint8Array(value)
  return null
}

export class DiagramStore {
  private db: Promise<IDBDatabase> | null = null

  private open(): Promise<IDBDatabase> {
    if (!this.db) {
      this.db = new Promise((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, 1)
        request.onupgradeneeded = () => {
          for (const name of [SCENES, PICTURES, DRAFTS]) request.result.createObjectStore(name)
        }
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error ?? new Error("Could not open the diagram storage."))
      })
      this.db.catch(() => (this.db = null))
    }
    return this.db
  }

  private async use<T>(store: StoreName, mode: IDBTransactionMode, run: (objects: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const db = await this.open()
    const transaction = db.transaction(store, mode)
    const result = requestResult(run(transaction.objectStore(store)))
    await new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(transaction.error ?? new Error("IndexedDB transaction failed."))
      transaction.onabort = () => reject(transaction.error ?? new Error("IndexedDB transaction stopped. The storage can be full."))
    })
    return result
  }

  async hasScene(sha: string): Promise<boolean> {
    return (await this.use(SCENES, "readonly", (s) => s.count(sha))) > 0
  }

  async putScene(sha: string, bytes: Uint8Array): Promise<void> {
    await this.use(SCENES, "readwrite", (s) => s.put(bytes, sha))
  }

  async getScene(sha: string): Promise<Uint8Array | null> {
    return bytesOf(await this.use<unknown>(SCENES, "readonly", (s) => s.get(sha)))
  }

  async sceneKeys(): Promise<string[]> {
    return (await this.use(SCENES, "readonly", (s) => s.getAllKeys())).filter((key): key is string => typeof key === "string")
  }

  async deleteScene(sha: string): Promise<void> {
    await this.use(SCENES, "readwrite", (s) => s.delete(sha))
  }

  async putPicture(sha: string, bytes: Uint8Array): Promise<void> {
    await this.use(PICTURES, "readwrite", (s) => s.put(bytes, sha))
  }

  async getPicture(sha: string): Promise<Uint8Array | null> {
    return bytesOf(await this.use<unknown>(PICTURES, "readonly", (s) => s.get(sha)))
  }

  async pictureKeys(): Promise<string[]> {
    return (await this.use(PICTURES, "readonly", (s) => s.getAllKeys())).filter((key): key is string => typeof key === "string")
  }

  async deletePicture(sha: string): Promise<void> {
    await this.use(PICTURES, "readwrite", (s) => s.delete(sha))
  }

  async putDraft(draft: Draft): Promise<void> {
    await this.use(DRAFTS, "readwrite", (s) => s.put(draft, draft.key))
  }

  async deleteDraft(key: string): Promise<void> {
    await this.use(DRAFTS, "readwrite", (s) => s.delete(key))
  }

  async drafts(): Promise<Draft[]> {
    const values: unknown[] = await this.use(DRAFTS, "readonly", (s) => s.getAll())
    return values.filter((value): value is Draft => typeof value === "object" && value !== null && typeof (value as Draft).key === "string" && typeof (value as Draft).scene === "string")
  }
}
