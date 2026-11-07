import { describe, expect, it } from "vitest"
import * as Y from "yjs"
import { InkDoc, pageKey } from "../src/ink/ink-doc"
import { makeStroke } from "../src/ink/stroke-model"
import { defaultOrderKey, isOrderKey, keyBetween, keyForSlot } from "../src/pages/order-key"
import { inkKey, isPageId, ownPageId, ownPageNumber, randomPageId } from "../src/pages/page-id"
import { PageList } from "../src/pages/page-list"
import { buildPages, entryShownSize, joinedSources, readPageInfo } from "../src/pages/page-model"
import { mapOutline, type OutlineItem } from "../src/pages/outline-map"
import { rotatePoint, rotationMatrix, shownSize, turn, unrotatePoint, type Rotation } from "../src/pages/rotation"

const SIZE = { width: 600, height: 800 }
const SHA_A = "a".repeat(64)
const SHA_B = "b".repeat(64)

function stroke(device: string, y: number) {
  return makeStroke({ tool: "pen", color: "#000000", width: 2, points: [10, y, 100, y], device, time: 1 })
}

function device(ownPages: number, doc = new Y.Doc()) {
  const ink = new InkDoc(doc, ownPages)
  const pages = new PageList(
    ink,
    Array.from({ length: ownPages }, () => SIZE),
    SHA_A,
  )
  return { doc, ink, pages }
}

const ids = (d: { pages: PageList }): string[] => d.pages.entries().map((entry) => entry.id)

// Two devices that work offline, then exchange everything.
function sync(a: Y.Doc, b: Y.Doc): void {
  Y.applyUpdate(a, Y.encodeStateAsUpdate(b), "remote")
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a), "remote")
}

describe("order keys", () => {
  it("makes default keys that sort like the page numbers", () => {
    const keys = Array.from({ length: 5000 }, (_v, i) => defaultOrderKey(i + 1))
    expect(keys.every(isOrderKey)).toBe(true)
    expect([...keys].sort()).toEqual(keys)
    expect(new Set(keys).size).toBe(keys.length)
  })

  it("finds a key between two keys", () => {
    const a = defaultOrderKey(2)
    const b = defaultOrderKey(3)
    const mid = keyBetween(a, b)
    expect(isOrderKey(mid)).toBe(true)
    expect(a < mid && mid < b).toBe(true)
  })

  it("finds a key before the first key and after the last key, many times", () => {
    let first = defaultOrderKey(1)
    for (let i = 0; i < 300; i++) {
      const before = keyBetween(null, first)
      expect(isOrderKey(before) && before < first).toBe(true)
      first = before
    }
    let last = defaultOrderKey(3)
    for (let i = 0; i < 300; i++) {
      const after = keyBetween(last, null)
      expect(isOrderKey(after) && after > last).toBe(true)
      last = after
    }
  })

  it("finds a key for 500 inserts at one place", () => {
    const a = defaultOrderKey(2)
    let b = defaultOrderKey(3)
    for (let i = 0; i < 500; i++) {
      const mid = keyBetween(a, b)
      expect(isOrderKey(mid) && a < mid && mid < b).toBe(true)
      b = mid
    }
    expect(b.length).toBeLessThan(200)
  })

  it("keeps order with random inserts", () => {
    const keys = [defaultOrderKey(1), defaultOrderKey(2), defaultOrderKey(3)]
    for (let i = 0; i < 2000; i++) {
      const slot = Math.floor(Math.random() * (keys.length + 1))
      keys.splice(slot, 0, keyForSlot(keys, slot))
    }
    expect([...keys].sort()).toEqual(keys)
    expect(new Set(keys).size).toBe(keys.length)
  })

  it("puts a page after two pages that share a key", () => {
    const keys = ["a1", "a1", "a2"]
    const key = keyForSlot(keys, 1)
    expect(key > "a1" && key < "a2").toBe(true)
  })

  it("refuses a key that this code did not make", () => {
    for (const bad of ["", "A" + "0".repeat(26), "a", "a10", "!!", 5, null]) expect(isOrderKey(bad)).toBe(false)
  })
})

describe("page ids", () => {
  it("maps an own page to the old ink key and an added page to its own key", () => {
    expect(inkKey(ownPageId(7))).toBe("page-7")
    expect(inkKey(ownPageId(7))).toBe(pageKey(7))
    expect(ownPageNumber("p12")).toBe(12)
    const id = randomPageId()
    expect(isPageId(id)).toBe(true)
    expect(ownPageNumber(id)).toBeNull()
    expect(inkKey(id)).toBe(`page-${id}`)
    for (const bad of ["p0", "p01", "info", "../x", "page-1", ""]) expect(isPageId(bad)).toBe(false)
  })
})

describe("page list", () => {
  it("shows every page of an old ink document with its ink, and writes nothing", () => {
    const doc = new Y.Doc()
    // An ink document from before unit 1.5: only the arrays "page-N".
    doc.getArray("page-2").push([stroke("old", 20)])
    const before = Y.encodeStateVector(doc)
    const { ink, pages } = device(3, doc)
    expect(pages.entries().map((e) => [e.id, e.inkKey, e.rotation, e.bookmarked])).toEqual([
      ["p1", "page-1", 0, false],
      ["p2", "page-2", 0, false],
      ["p3", "page-3", 0, false],
    ])
    expect(ink.strokes(pages.entries()[1]!.inkKey).length).toBe(1)
    expect(Y.encodeStateVector(doc)).toEqual(before)
  })

  it("adds a lined page after page 2 with the size of page 2, and Undo removes it", () => {
    const d = device(3)
    const id = d.pages.addTemplate("p2", "lined")
    expect(ids(d)).toEqual(["p1", "p2", id, "p3"])
    expect(d.pages.entry(id)).toMatchObject({ width: 600, height: 800, source: { kind: "template", template: "lined" } })
    d.ink.undoManager.undo()
    expect(ids(d)).toEqual(["p1", "p2", "p3"])
    d.ink.undoManager.redo()
    expect(ids(d)).toEqual(["p1", "p2", id, "p3"])
  })

  it("adds at the end, and keeps the order after 100 inserts at one place", () => {
    const d = device(3)
    const end = d.pages.addTemplate(null, "blank")
    expect(ids(d).at(-1)).toBe(end)
    const added: string[] = []
    for (let i = 0; i < 100; i++) added.push(d.pages.addTemplate("p2", "grid"))
    expect(ids(d)).toEqual(["p1", "p2", ...added.reverse(), "p3", end])
  })

  it("keeps the ink of an added page and shows it in the same place after a reload", () => {
    const d = device(2)
    const id = d.pages.addTemplate("p1", "blank")
    const key = d.pages.entry(id)!.inkKey
    d.ink.addStroke(key, stroke("A", 5))
    const copy = new Y.Doc()
    Y.applyUpdate(copy, Y.encodeStateAsUpdate(d.doc))
    const again = device(2, copy)
    expect(ids(again)).toEqual(["p1", id, "p2"])
    expect(again.ink.strokes(key).length).toBe(1)
  })

  it("moves a page, rotates a page and marks a bookmark, each as one undo step", () => {
    const d = device(4)
    expect(d.pages.move("p4", 0)).toBe(true)
    expect(ids(d)).toEqual(["p4", "p1", "p2", "p3"])
    expect(d.pages.move("p4", 0)).toBe(false)
    d.pages.move("p1", 3)
    expect(ids(d)).toEqual(["p4", "p2", "p3", "p1"])
    d.pages.rotate("p2", 1)
    d.pages.rotate("p2", 1)
    d.pages.rotate("p3", -1)
    expect(d.pages.entry("p2")?.rotation).toBe(180)
    expect(d.pages.entry("p3")?.rotation).toBe(270)
    d.pages.toggleBookmark("p3")
    d.pages.toggleBookmark("p1")
    expect(d.pages.bookmarked().map((e) => e.id)).toEqual(["p3", "p1"])
    d.pages.toggleBookmark("p3")
    expect(d.pages.bookmarked().map((e) => e.id)).toEqual(["p1"])
    d.ink.undoManager.undo()
    expect(d.pages.bookmarked().map((e) => e.id)).toEqual(["p3", "p1"])
    d.ink.undoManager.undo()
    d.ink.undoManager.undo()
    expect(d.pages.entry("p3")?.rotation).toBe(270)
    d.ink.undoManager.undo()
    expect(d.pages.entry("p3")?.rotation).toBe(0)
    expect(d.pages.entry("p2")?.rotation).toBe(180)
  })

  it("deletes a page, keeps its ink, and refuses to delete the last page", () => {
    const d = device(2)
    d.ink.addStroke(pageKey(1), stroke("A", 5))
    expect(d.pages.remove("p1")).toBe(true)
    expect(ids(d)).toEqual(["p2"])
    expect(d.ink.strokes(pageKey(1)).length).toBe(1)
    expect(d.pages.remove("p2")).toBe(false)
    d.ink.undoManager.undo()
    expect(ids(d)).toEqual(["p1", "p2"])
  })

  it("tells the listeners once for one change", async () => {
    const d = device(2)
    let calls = 0
    d.pages.onChange(() => (calls += 1))
    d.pages.addTemplate("p1", "blank")
    await Promise.resolve()
    expect(calls).toBe(1)
  })

  it("joins pages of another PDF after a page, in order, with the sizes of that PDF", () => {
    const d = device(2)
    const added = d.pages.addJoined("p1", SHA_B, [
      { n: 1, width: 300, height: 400 },
      { n: 2, width: 310, height: 410 },
      { n: 3, width: 320, height: 420 },
    ])
    expect(ids(d)).toEqual(["p1", ...added, "p2"])
    expect(d.pages.entries().slice(1, 4).map((e) => [e.source, e.width])).toEqual([
      [{ kind: "joined", sha256: SHA_B, n: 1 }, 300],
      [{ kind: "joined", sha256: SHA_B, n: 2 }, 310],
      [{ kind: "joined", sha256: SHA_B, n: 3 }, 320],
    ])
    expect(d.pages.sources()).toEqual([SHA_B])
    // A deleted joined page still names its source: Undo can bring it back.
    d.pages.remove(added[0] as string)
    d.pages.remove(added[1] as string)
    d.pages.remove(added[2] as string)
    expect(d.pages.sources()).toEqual([SHA_B])
    expect(joinedSources(new Map())).toEqual([])
  })

  it("ignores malformed values from another version", () => {
    expect(readPageInfo({ k: "lined", w: -1, h: 5 })).toBeNull()
    expect(readPageInfo({ k: "pdf", sha: "short", n: 1, w: 1, h: 1 })).toBeNull()
    expect(readPageInfo({ k: "other", w: 1, h: 1 })).toBeNull()
    const maps = {
      info: new Map<string, unknown>([["abcdefghijkl", { k: "grid", w: 100, h: 200 }], ["zzzzzzzzzzzz", "junk"], ["p1", { k: "grid", w: 1, h: 1 }]]),
      order: new Map<string, unknown>([["abcdefghijkl", "not a key"], ["p2", 5]]),
      rotation: new Map<string, unknown>([["p1", 45]]),
      deleted: new Map<string, unknown>(),
      bookmarks: new Map<string, unknown>(),
    }
    const list = buildPages([SIZE, SIZE], maps)
    // An added page with a bad key goes to the end. A bad rotation is 0.
    expect(list.map((e) => e.id)).toEqual(["p1", "p2", "abcdefghijkl"])
    expect(list[0]?.rotation).toBe(0)
  })
})

describe("two devices", () => {
  it("keeps an added page of A and a move of B", () => {
    const a = device(4)
    const b = device(4)
    const added = a.pages.addTemplate("p1", "lined")
    b.pages.move("p4", 0)
    sync(a.doc, b.doc)
    expect(ids(a)).toEqual(ids(b))
    expect(ids(a)).toContain(added)
    expect(ids(a)[0]).toBe("p4")
    expect(ids(a)).toHaveLength(5)
  })

  it("keeps both inserts at the same place, in the same order on both devices", () => {
    const a = device(3)
    const b = device(3)
    const fromA = a.pages.addTemplate("p1", "blank")
    const fromB = b.pages.addTemplate("p1", "grid")
    sync(a.doc, b.doc)
    expect(ids(a)).toEqual(ids(b))
    expect(ids(a).slice(1, 3).sort()).toEqual([fromA, fromB].sort())
    expect(ids(a)[0]).toBe("p1")
    expect(ids(a)[3]).toBe("p2")
  })

  it("keeps the move of A and the rotation of B on the same page", () => {
    const a = device(3)
    const b = device(3)
    a.pages.move("p3", 0)
    b.pages.rotate("p3", 1)
    sync(a.doc, b.doc)
    expect(ids(a)).toEqual(["p3", "p1", "p2"])
    expect(a.pages.entry("p3")?.rotation).toBe(90)
    expect(ids(b)).toEqual(ids(a))
  })

  it("hides a page that A deletes, keeps the ink that B drew, and brings both back with Undo", () => {
    const a = device(3)
    const b = device(3)
    a.pages.remove("p2")
    b.ink.addStroke(pageKey(2), stroke("B", 40))
    sync(a.doc, b.doc)
    expect(ids(a)).toEqual(["p1", "p3"])
    expect(ids(b)).toEqual(["p1", "p3"])
    expect(a.ink.strokes(pageKey(2)).length).toBe(1)
    a.ink.undoManager.undo()
    expect(ids(a)).toEqual(["p1", "p2", "p3"])
    expect(a.ink.strokes(pageKey(2)).map((s) => s.dev)).toEqual(["B"])
    sync(a.doc, b.doc)
    expect(ids(b)).toEqual(["p1", "p2", "p3"])
  })

  it("never puts a change of the other device on the undo stack", () => {
    const a = device(3)
    const b = device(3)
    b.pages.addTemplate("p1", "blank")
    b.pages.rotate("p1", 1)
    sync(a.doc, b.doc)
    expect(a.ink.undoManager.canUndo()).toBe(false)
    a.ink.undoManager.undo()
    expect(a.pages.entries()).toHaveLength(4)
    expect(a.pages.entry("p1")?.rotation).toBe(90)
  })
})

describe("rotation", () => {
  const size = { width: 600, height: 800 }
  const rotations: Rotation[] = [0, 90, 180, 270]

  it("maps a point there and back for every rotation", () => {
    for (const rotation of rotations) {
      for (let i = 0; i < 50; i++) {
        const p = { x: Math.random() * size.width, y: Math.random() * size.height }
        const shown = rotatePoint(rotation, size, p)
        const back = unrotatePoint(rotation, size, shown)
        expect(back.x).toBeCloseTo(p.x, 9)
        expect(back.y).toBeCloseTo(p.y, 9)
        const box = shownSize(size, rotation)
        expect(shown.x).toBeGreaterThanOrEqual(-1e-9)
        expect(shown.x).toBeLessThanOrEqual(box.width + 1e-9)
        expect(shown.y).toBeGreaterThanOrEqual(-1e-9)
        expect(shown.y).toBeLessThanOrEqual(box.height + 1e-9)
      }
    }
  })

  it("turns the corners of the page clockwise", () => {
    // The top left corner goes to the top right after 90 degrees.
    expect(rotatePoint(90, size, { x: 0, y: 0 })).toEqual({ x: 800, y: 0 })
    expect(rotatePoint(180, size, { x: 0, y: 0 })).toEqual({ x: 600, y: 800 })
    expect(rotatePoint(270, size, { x: 0, y: 0 })).toEqual({ x: 0, y: 600 })
  })

  it("gives a canvas matrix that matches the point map", () => {
    for (const rotation of rotations) {
      const [a, b, c, d, e, f] = rotationMatrix(rotation, size)
      const p = { x: 123, y: 456 }
      const shown = rotatePoint(rotation, size, p)
      expect(a * p.x + c * p.y + e).toBeCloseTo(shown.x, 9)
      expect(b * p.x + d * p.y + f).toBeCloseTo(shown.y, 9)
    }
  })

  it("swaps the size for 90 and 270, and turns in steps of 90", () => {
    expect(shownSize(size, 90)).toEqual({ width: 800, height: 600 })
    expect(shownSize(size, 180)).toEqual(size)
    expect(turn(0, -1)).toBe(270)
    expect(turn(270, 1)).toBe(0)
    expect(turn(90, 2)).toBe(270)
    const entry = buildPages([size], { info: new Map(), order: new Map(), rotation: new Map([["p1", 90]]), deleted: new Map(), bookmarks: new Map() })[0]!
    expect(entryShownSize(entry)).toEqual({ width: 800, height: 600 })
  })
})

describe("contents", () => {
  const outline: OutlineItem[] = [
    { title: "One", pageNumber: 1, items: [{ title: "One A", pageNumber: 3, items: [] }] },
    { title: "Two", pageNumber: 2, items: [] },
    { title: "No page", pageNumber: null, items: [] },
  ]

  it("maps each entry to its place in the page list", () => {
    const d = device(4)
    d.pages.move("p3", 0)
    const nodes = mapOutline(outline, d.pages.entries())
    expect(nodes[0]).toMatchObject({ title: "One", target: "p1", position: 2, deleted: false })
    expect(nodes[0]?.children[0]).toMatchObject({ target: "p3", position: 1, deleted: false })
    expect(nodes[1]).toMatchObject({ target: "p2", position: 3 })
    expect(nodes[2]).toMatchObject({ target: null, position: null, deleted: false })
  })

  it("marks an entry whose page is deleted", () => {
    const d = device(4)
    d.pages.remove("p2")
    const nodes = mapOutline(outline, d.pages.entries())
    expect(nodes[1]).toMatchObject({ target: null, position: null, deleted: true })
    d.pages.addTemplate("p1", "blank")
    expect(mapOutline(outline, d.pages.entries())[0]?.children[0]).toMatchObject({ target: "p3", position: 3 })
  })
})
