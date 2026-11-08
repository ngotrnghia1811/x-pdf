import * as Y from "yjs"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { CopyQueue } from "../src/export/copy-queue"
import { hasChanges } from "../src/export/ink-changes"

// The schedule of Keep ink copies (Q-A 12.5 line 5) and the test for a PDF
// that has changes.

describe("copy queue", () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  function queue(delay = 5000): { queue: CopyQueue; written: string[]; release: () => void } {
    const written: string[] = []
    let gate: (() => void) | null = null
    const release = (): void => {
      gate?.()
      gate = null
    }
    const q = new CopyQueue(async (id) => {
      written.push(id)
      if (id.startsWith("slow")) await new Promise<void>((resolve) => (gate = resolve))
    }, delay)
    return { queue: q, written, release }
  }

  it("writes 5 seconds after the last change", async () => {
    const { queue: q, written } = queue()
    q.touch("a")
    await vi.advanceTimersByTimeAsync(4_000)
    q.touch("a")
    await vi.advanceTimersByTimeAsync(4_000)
    expect(written).toEqual([])
    await vi.advanceTimersByTimeAsync(1_000)
    expect(written).toEqual(["a"])
  })

  it("writes one copy at a time, in the order of the waits", async () => {
    const { queue: q, written, release } = queue()
    q.touch("slow1")
    await vi.advanceTimersByTimeAsync(1_000)
    q.touch("b")
    await vi.advanceTimersByTimeAsync(4_000)
    expect(written).toEqual(["slow1"])
    await vi.advanceTimersByTimeAsync(1_000)
    expect(written).toEqual(["slow1"])
    release()
    await vi.advanceTimersByTimeAsync(0)
    expect(written).toEqual(["slow1", "b"])
  })

  it("runs a PDF again when it changes while its copy is in the writing", async () => {
    const { queue: q, written, release } = queue()
    q.touch("slow1")
    await vi.advanceTimersByTimeAsync(5_000)
    expect(written).toEqual(["slow1"])
    q.touch("slow1")
    release()
    await vi.advanceTimersByTimeAsync(0)
    expect(written).toEqual(["slow1"])
    await vi.advanceTimersByTimeAsync(5_000)
    expect(written).toEqual(["slow1", "slow1"])
    release()
  })

  it("now() writes the PDFs at once, one at a time, and drops the wait of a PDF", async () => {
    const { queue: q, written } = queue()
    q.touch("a")
    q.now(["a", "b", "c"])
    await vi.advanceTimersByTimeAsync(0)
    expect(written).toEqual(["a", "b", "c"])
    await vi.advanceTimersByTimeAsync(10_000)
    expect(written).toEqual(["a", "b", "c"])
  })

  it("clear() drops the waiting copies and stop() ends the queue", async () => {
    const { queue: q, written } = queue()
    q.touch("a")
    q.clear()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(written).toEqual([])
    expect(q.pending).toBe(0)
    q.stop()
    q.touch("b")
    q.now(["c"])
    await vi.advanceTimersByTimeAsync(10_000)
    expect(written).toEqual([])
  })

  it("goes on after a write that fails", async () => {
    const written: string[] = []
    const q = new CopyQueue(async (id) => {
      written.push(id)
      if (id === "bad") throw new Error("no")
    }, 100)
    q.now(["bad", "good"])
    await vi.advanceTimersByTimeAsync(0)
    expect(written).toEqual(["bad", "good"])
  })
})

describe("a PDF with changes", () => {
  it("is false for an empty document and for bookmarks only", () => {
    const doc = new Y.Doc()
    expect(hasChanges(doc)).toBe(false)
    doc.getMap("pages-bookmarks").set("p1", true)
    doc.getArray("page-1")
    expect(hasChanges(doc)).toBe(false)
  })

  it("is true for a stroke, for an added page and for a rotation", () => {
    const stroke = new Y.Doc()
    stroke.getArray("page-1").push([{ id: "s" }])
    expect(hasChanges(stroke)).toBe(true)
    const rotated = new Y.Doc()
    rotated.getMap("pages-rotation").set("p1", 90)
    expect(hasChanges(rotated)).toBe(true)
  })

  it("is true for a text box or a comment, also after the user deleted it", () => {
    const doc = new Y.Doc()
    const map = doc.getMap<Y.Map<unknown>>("items-page-1")
    expect(hasChanges(doc)).toBe(false)
    map.set("a", new Y.Map())
    expect(hasChanges(doc)).toBe(true)
    map.delete("a")
    expect(hasChanges(doc)).toBe(true)
    const loaded = new Y.Doc()
    Y.applyUpdate(loaded, Y.encodeStateAsUpdate(doc))
    expect(hasChanges(loaded)).toBe(true)
  })

  it("is true for a document that loads from an update and was never read", () => {
    const source = new Y.Doc()
    source.getArray("page-abcdef").push([{ id: "s" }])
    const loaded = new Y.Doc()
    Y.applyUpdate(loaded, Y.encodeStateAsUpdate(source))
    expect(hasChanges(loaded)).toBe(true)
  })

  it("stays true after the user erased the last stroke, so the old copy loses it", () => {
    const doc = new Y.Doc()
    const page = doc.getArray("page-1")
    page.push([{ id: "s" }])
    page.delete(0, 1)
    expect(page.length).toBe(0)
    expect(hasChanges(doc)).toBe(true)
  })

  it("stays true after a page change was taken back", () => {
    const doc = new Y.Doc()
    const rotation = doc.getMap("pages-rotation")
    rotation.set("p1", 90)
    rotation.delete("p1")
    expect(hasChanges(doc)).toBe(true)
  })
})
