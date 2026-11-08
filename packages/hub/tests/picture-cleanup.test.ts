import { describe, expect, it } from "vitest"
import * as Y from "yjs"
import { libraryEntries } from "../src/sync-hub"
import { goneEntries, planCleanup, rememberEntryBytes } from "../src/cleanup"
import { retainLibraryPictures } from "../src/picture-retention"

describe("picture bytes cleanup", () => {
  it("keeps picture bytes of active and trashed PDFs and frees them after Empty Trash", () => {
    const doc = new Y.Doc()
    const files = doc.getMap<Y.Map<unknown>>("files")
    const entry = new Y.Map<unknown>()
    entry.set("sha256", "a".repeat(64))
    entry.set("pictures", ["b".repeat(64)])
    files.set("pdf", entry)
    for (const trashedAt of [null, 1]) {
      entry.set("trashedAt", trashedAt)
      const entries = libraryEntries(doc)
      expect(entries.get("pdf")).toEqual(["a".repeat(64), "b".repeat(64)])
      const input = { entries, gone: new Map(), rooms: [], files: [{ sha256: "b".repeat(64), mtimeMs: 0 }], now: 1000, graceMs: 10 }
      expect(planCleanup(input).files).toEqual([])
    }
    const before = libraryEntries(doc)
    files.delete("pdf")
    const entries = libraryEntries(doc)
    expect(planCleanup({ entries, gone: goneEntries(before, entries), rooms: [], files: [{ sha256: "b".repeat(64), mtimeMs: 1000 }], now: 1000, graceMs: 5000 }).files).toEqual(["b".repeat(64)])
  })

  it("frees a picture inserted and emptied before the next cleanup", () => {
    const known = new Map([["pdf", ["a".repeat(64)]]])
    rememberEntryBytes(known, new Map([["pdf", ["a".repeat(64), "b".repeat(64)]]]))
    const entries = new Map<string, string[]>()
    rememberEntryBytes(known, entries)
    expect(planCleanup({ entries, gone: goneEntries(known, entries), rooms: [], files: [{ sha256: "b".repeat(64), mtimeMs: 1000 }], now: 1000, graceMs: 5000 }).files).toEqual(["b".repeat(64)])
  })

  it("retains a closed peer's pictures when a stale plain list wins on the hub", () => {
    const doc = new Y.Doc()
    const files = doc.getMap<Y.Map<unknown>>("files")
    const entry = new Y.Map<unknown>()
    const known = new Map<string, Set<string>>()
    files.set("pdf", entry)
    entry.set("pictures", ["a".repeat(64)])
    retainLibraryPictures(doc, known)
    entry.set("pictures", ["b".repeat(64)])
    retainLibraryPictures(doc, known)
    expect(entry.get("pictures")).toEqual(["a".repeat(64), "b".repeat(64)])
    files.delete("pdf")
    retainLibraryPictures(doc, known)
    expect(known.size).toBe(0)
  })
})
