import { describe, expect, it } from "vitest"
import * as Y from "yjs"
import { InkDoc } from "../src/ink/ink-doc"
import { readItem } from "../src/ink/page-items"
import { cropPicture, fitPicture, fullPicture, isPicture, shrinkPicture, validCrop, type PictureItem } from "../src/ink/picture-item"
import { itemBox, selectItems, transformedFields, transformedItem } from "../src/ink/item-geometry"
import { Library, namedBytes } from "../src/library/library-model"
import { PageList } from "../src/pages/page-list"

const A = "a".repeat(64)
const B = "b".repeat(64)
const C = "c".repeat(64)
const KEY = "page-1"
const input = { sha256: A, x: 100, y: 120, w: 200, h: 100, crop: [0, 0, 1, 1] as [number, number, number, number], naturalWidth: 1000, naturalHeight: 500, device: "a" }
const picture = (): PictureItem => ({ ...input, id: "pic", kind: "pic", t: 1, size: 0, text: "", boxes: [], color: "#000000" })
function pair(): { a: InkDoc; b: InkDoc; sync(): void } {
  const a = new InkDoc(new Y.Doc(), 1)
  const b = new InkDoc(new Y.Doc(), 1)
  return { a, b, sync: () => {
    const ab = Y.encodeStateAsUpdate(a.doc, Y.encodeStateVector(b.doc))
    const ba = Y.encodeStateAsUpdate(b.doc, Y.encodeStateVector(a.doc))
    Y.applyUpdate(a.doc, ba, "remote")
    Y.applyUpdate(b.doc, ab, "remote")
  } }
}

describe("picture fields and geometry", () => {
  it("writes one complete picture and one undo step", () => {
    const ink = new InkDoc(new Y.Doc(), 1)
    const reads: unknown[] = []
    ink.items.observe(KEY, () => reads.push(ink.items.list(KEY)))
    const id = ink.items.addPicture(KEY, input)
    ink.endStep()
    expect(reads).toHaveLength(1)
    expect(ink.items.get(KEY, id)).toMatchObject({ ...input, kind: "pic" })
    expect(ink.items.text(KEY, id)).toBeNull()
    ink.undoManager.undo()
    expect(ink.items.list(KEY)).toEqual([])
    ink.undoManager.redo()
    expect(ink.items.get(KEY, id)).toMatchObject(input)
  })

  for (const [field, value] of [["sha256", "bad"], ["x", NaN], ["y", Infinity], ["w", 0], ["h", -1], ["naturalWidth", "100"], ["naturalHeight", 0], ["device", null], ["crop", [0, 0, 0, 1]], ["crop", [-1, 0, 1, 1]], ["crop", [0, 0, 2, 1]], ["crop", [0, 0, 1]], ["t", NaN]] as const) {
    it(`refuses invalid ${field}: ${JSON.stringify(value)}`, () => {
      const ink = new InkDoc(new Y.Doc(), 1)
      const id = ink.items.addPicture(KEY, input)
      const map = ink.items.map(KEY).get(id)!
      map.set(field, value)
      expect(readItem(id, map)).toBeNull()
    })
  }

  it("crops with fractions and widens to the full stored image again", () => {
    const original = picture()
    const cropped = { ...original, ...cropPicture(original, [0.25, 0.1, 0.75, 0.8]) }
    expect(cropped).toMatchObject({ x: 150, y: 130, w: 100, h: 70 })
    expect(fullPicture(cropped)).toMatchObject({ x: 100, y: 120, w: 200 })
    expect(fullPicture(cropped).h).toBeCloseTo(100, 10)
    expect(cropPicture(cropped, [0, 0, 1, 1])).toMatchObject({ x: 100, y: 120, w: 200, crop: [0, 0, 1, 1] })
    expect(cropPicture(cropped, [0, 0, 1, 1]).h).toBeCloseTo(100, 10)
    expect(validCrop([0, 0, NaN, 1])).toBe(false)
  })

  it("fits tall, wide, small and seeded sizes inside half of the page", () => {
    let seed = 7231
    for (let i = 0; i < 300; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      const natural = { width: 1 + seed % 10000, height: 1 + (seed >>> 9) % 10000 }
      const page = { width: 612, height: 792 }
      const fit = fitPicture(natural, page, { x: i % 2 ? -20 : 900, y: i % 2 ? 900 : -20 })
      expect(fit.w).toBeLessThanOrEqual(306.00001)
      expect(fit.h).toBeLessThanOrEqual(396.00001)
      expect(fit.x).toBeGreaterThanOrEqual(0)
      expect(fit.y).toBeGreaterThanOrEqual(0)
      expect(fit.x + fit.w).toBeLessThanOrEqual(page.width)
      expect(fit.y + fit.h).toBeLessThanOrEqual(page.height)
      expect(fit.w / fit.h).toBeCloseTo(natural.width / natural.height)
      const shrunk = shrinkPicture(natural)
      expect(Math.max(shrunk.width, shrunk.height)).toBeLessThanOrEqual(2048)
    }
    expect(shrinkPicture({ width: 4000, height: 1000 })).toEqual({ width: 2048, height: 512 })
    expect(shrinkPicture({ width: 10, height: 20 })).toEqual({ width: 10, height: 20 })
  })

  it("selects when any part is in the loop or the loop cuts it, and preserves the shape in transforms", () => {
    const pic = picture()
    // Q-A 19.2 line 5: a loop in the middle, a loop at a corner, and a loop that cuts through.
    expect(selectItems([pic], [190, 160, 210, 160, 210, 180, 190, 180])).toEqual([pic])
    expect(selectItems([pic], [90, 110, 110, 110, 110, 130, 90, 130])).toEqual([pic])
    expect(selectItems([pic], [150, 100, 160, 100, 160, 240, 150, 240])).toEqual([pic])
    expect(selectItems([pic], [20, 20, 60, 20, 60, 60, 20, 60])).toEqual([])
    const moved = transformedItem(pic, { scale: 2, anchorX: 100, anchorY: 120, dx: 12, dy: 20 })
    expect(isPicture(moved) && moved.w / moved.h).toBe(2)
    expect(itemBox(moved)).toEqual({ minX: 112, minY: 140, maxX: 512, maxY: 340 })
  })

  it("makes move, resize, duplicate, crop and delete each one undo step", () => {
    const ink = new InkDoc(new Y.Doc(), 1)
    const id = ink.items.addPicture(KEY, input)
    ink.endStep()
    for (const scale of [1, 1.5]) {
      ink.items.update(KEY, new Map([[id, transformedFields(picture(), { scale, anchorX: 0, anchorY: 0, dx: 10, dy: 20 })]]))
      ink.endStep()
      ink.undoManager.undo()
      expect(ink.items.get(KEY, id)).toMatchObject(input)
    }
    const [copy] = ink.items.addCopies(KEY, [picture()])
    ink.endStep()
    expect(copy).not.toBe(id)
    ink.undoManager.undo()
    expect(ink.items.list(KEY)).toHaveLength(1)
    ink.items.update(KEY, new Map([[id, cropPicture(picture(), [0.2, 0, 0.8, 1])]]))
    ink.endStep()
    ink.undoManager.undo()
    expect(ink.items.get(KEY, id)).toMatchObject(input)
    ink.items.remove(KEY, id)
    ink.endStep()
    ink.undoManager.undo()
    expect(ink.items.get(KEY, id)).toMatchObject(input)
  })

  it("copies a picture with a new item id when a page is copied", () => {
    const ink = new InkDoc(new Y.Doc(), 1)
    const pages = new PageList(ink, [{ width: 612, height: 792 }], A)
    const id = ink.items.addPicture(KEY, input)
    ink.endStep()
    pages.copyPages(["p1"], "p1", "after")
    const copied = pages.entries()[1]!
    const item = ink.items.list(copied.inkKey)[0]!
    expect(item.id).not.toBe(id)
    expect(item).toMatchObject(input)
    ink.undoManager.undo()
    expect(pages.entries()).toHaveLength(1)
  })
})

describe("picture merge and byte retention", () => {
  it("keeps offline inserts from both devices", () => {
    const { a, b, sync } = pair()
    a.items.addPicture(KEY, input)
    b.items.addPicture(KEY, { ...input, sha256: B })
    sync()
    expect(a.items.list(KEY)).toHaveLength(2)
    expect(b.items.list(KEY)).toEqual(a.items.list(KEY))
  })

  it("merges crop dimensions and move position by field, then converges", () => {
    const { a, b, sync } = pair()
    const id = a.items.addPicture(KEY, input)
    a.endStep()
    sync()
    a.items.update(KEY, new Map([[id, cropPicture(picture(), [0, 0, 0.5, 1])]]))
    b.items.update(KEY, new Map([[id, transformedFields(picture(), { scale: 1, anchorX: 0, anchorY: 0, dx: 30, dy: 40 })]]))
    sync()
    const item = a.items.get(KEY, id)
    expect(item).toMatchObject({ w: 100, h: 100, crop: [0, 0, 0.5, 1] })
    expect(item?.x === 100 || item?.x === 130).toBe(true)
    expect(b.items.get(KEY, id)).toEqual(item)
    b.undoManager.undo()
    sync()
    expect(a.items.get(KEY, id)).toMatchObject({ w: 100, crop: [0, 0, 0.5, 1] })
  })

  for (const cropFirst of [true, false]) for (const cropClientWins of [true, false]) {
    it(`keeps a valid picture after conflicting Undo, crop first ${cropFirst}, crop client wins ${cropClientWins}`, () => {
      const { a, b, sync } = pair()
      a.doc.clientID = cropClientWins ? 22 : 11
      b.doc.clientID = cropClientWins ? 11 : 22
      const id = a.items.addPicture(KEY, input)
      a.endStep()
      sync()
      a.items.update(KEY, new Map([[id, cropPicture(picture(), [0.2, 0.1, 0.8, 0.9])]]))
      a.endStep()
      b.items.update(KEY, new Map([[id, transformedFields(picture(), { scale: 1, anchorX: 0, anchorY: 0, dx: 30, dy: 40 })]]))
      b.endStep()
      sync()
      const first = cropFirst ? a : b
      const second = cropFirst ? b : a
      first.undoManager.undo()
      sync()
      expect(a.items.get(KEY, id)).not.toBeNull()
      expect(a.items.get(KEY, id)).toEqual(b.items.get(KEY, id))
      second.undoManager.undo()
      sync()
      expect(a.items.get(KEY, id)).not.toBeNull()
      expect(a.items.get(KEY, id)).toEqual(b.items.get(KEY, id))
    })
  }

  it("repairs concurrent plain picture lists and keeps Undo bytes until Empty Trash", () => {
    const a = new Library(new Y.Doc())
    const id = a.addFile({ name: "a", sha256: A, size: 2, pageCount: 1, groupId: null })
    const bdoc = new Y.Doc()
    Y.applyUpdate(bdoc, Y.encodeStateAsUpdate(a.doc))
    const b = new Library(bdoc)
    a.addPictures(id, [B])
    b.addPictures(id, [C])
    for (let n = 0; n < 4; n++) {
      Y.applyUpdate(a.doc, Y.encodeStateAsUpdate(b.doc))
      Y.applyUpdate(b.doc, Y.encodeStateAsUpdate(a.doc))
    }
    expect(a.file(id)?.pictures).toEqual([B, C])
    expect(b.file(id)?.pictures).toEqual([B, C])
    a.trashFile(id)
    expect(namedBytes(a.file(id)!)).toEqual([A, B, C])
    expect(a.emptyTrash().unusedSha256.sort()).toEqual([A, B, C])
  })
})
