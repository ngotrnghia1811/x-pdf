import "fake-indexeddb/auto"
import { describe, expect, it } from "vitest"
import { CONTENT_DB, PLANS, TEXTS, contentStore } from "../src/content-search/content-store"
import { CONTENT_VERSION, makeRecord } from "../src/content-search/text-record"

describe("content store", () => {
  it("uses a database of its own and not the one of the PDF bytes", () => {
    // "x-pdf-files" holds the PDF bytes. Its cleanup deletes each key that the library does not name.
    expect(CONTENT_DB).not.toBe("x-pdf-files")
  })

  it("stores, lists and deletes the text of a PDF", async () => {
    await contentStore.putText(makeRecord("sha-a", ["one", "two"]))
    await contentStore.putText(makeRecord("sha-b", ["three"]))
    const all = await contentStore.allTexts()
    expect(all.map((record) => record.sha).sort()).toEqual(["sha-a", "sha-b"])
    await contentStore.deleteText("sha-a")
    expect((await contentStore.allTexts()).map((record) => record.sha)).toEqual(["sha-b"])
  })

  it("replaces the text of a PDF with the same SHA-256", async () => {
    await contentStore.putText(makeRecord("sha-c", ["old"]))
    await contentStore.putText(makeRecord("sha-c", ["new"]))
    const record = (await contentStore.allTexts()).find((r) => r.sha === "sha-c")
    expect(record?.pages).toEqual(["new"])
  })

  it("stores, lists and deletes a plan", async () => {
    const plan = { fileId: "f1", sha: "sha-a", pageCount: 1, pages: [{ view: 1, sha: "sha-a", page: 1 }] }
    await contentStore.putPlan(plan)
    expect(await contentStore.allPlans()).toEqual([plan])
    await contentStore.deletePlan("f1")
    expect(await contentStore.allPlans()).toEqual([])
  })

  it("drops a record of another version and a value that is not a plan", async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(CONTENT_DB, 1)
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction([TEXTS, PLANS], "readwrite")
      transaction.objectStore(TEXTS).put({ sha: "old", version: CONTENT_VERSION + 1, pages: ["x"] }, "old")
      transaction.objectStore(PLANS).put({ nonsense: true }, "bad")
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(transaction.error)
    })
    db.close()
    expect((await contentStore.allTexts()).some((record) => record.sha === "old")).toBe(false)
    expect(await contentStore.allPlans()).toEqual([])
  })
})
