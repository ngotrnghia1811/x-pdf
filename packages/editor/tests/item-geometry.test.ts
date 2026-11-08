import { describe, expect, it } from "vitest"
import { hitItem, itemBox, selectItems, transformedFields } from "../src/ink/item-geometry"
import type { PageItem } from "../src/ink/page-items"

const text: PageItem = { id: "text", kind: "text", t: 1, x: 20, y: 30, w: 100, size: 14, color: "#000000", text: "Xin chào", boxes: [] }
const note: PageItem = { ...text, id: "note", kind: "note", x: 150, y: 40 }
const hl: PageItem = { ...text, id: "hl", kind: "hl", boxes: [10, 100, 30, 10, 50, 100, 20, 10, 80, 100, 40, 10] }
const loop = [0, 0, 200, 0, 200, 130, 0, 130]

describe("mixed item geometry for the lasso", () => {
  it("selects a text box, a note center and most highlight words", () => {
    expect(selectItems([text, note, hl], loop).map((i) => i.id)).toEqual(["text", "note", "hl"])
    expect(selectItems([hl], [0, 90, 72, 90, 72, 120, 0, 120])).toEqual([hl])
    expect(selectItems([hl], [0, 90, 42, 90, 42, 120, 0, 120])).toEqual([])
    expect(selectItems([note], [149, 39, 155, 39, 155, 45, 149, 45])).toEqual([])
    expect(selectItems([text], [])).toEqual([])
  })
  it("hits the words, not the spaces between lines", () => {
    expect(hitItem(hl, 20, 105, 0)).toBe(true)
    expect(hitItem(hl, 45, 105, 0)).toBe(false)
    expect(hitItem(text, 21, 32, 0)).toBe(true)
    expect(itemBox(note)).toEqual({ minX: 150, minY: 40, maxX: 170, maxY: 60 })
  })
  it("moves all kinds and scales text and word boxes, not note icons", () => {
    const t = { dx: 5, dy: 10, scale: 2, anchorX: 0, anchorY: 0 }
    expect(transformedFields(text, t)).toEqual({ x: 45, y: 70, size: 28, w: 200 })
    expect(transformedFields(note, t)).toEqual({ x: 305, y: 90 })
    expect(transformedFields(hl, t).boxes).toEqual([25, 210, 60, 20, 105, 210, 40, 20, 165, 210, 80, 20])
    expect(transformedFields(text, { ...t, scale: 100 })).toMatchObject({ size: 48, w: 100 * 48 / 14 })
    expect(transformedFields(text, { ...t, scale: 0.01 })).toMatchObject({ size: 8 })
  })
})
