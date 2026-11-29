import { describe, expect, it } from "vitest"
import { hitItem, itemBox, selectItems, transformedFields } from "../src/ink/item-geometry"
import type { PageItem } from "../src/ink/page-items"

const text: PageItem = { id: "text", kind: "text", t: 1, x: 20, y: 30, w: 100, size: 14, color: "#000000", text: "Xin chào", boxes: [] }
const note: PageItem = { ...text, id: "note", kind: "note", x: 150, y: 40 }
const hl: PageItem = { ...text, id: "hl", kind: "hl", boxes: [10, 100, 30, 10, 50, 100, 20, 10, 80, 100, 40, 10] }
const loop = [0, 0, 200, 0, 200, 130, 0, 130]

describe("mixed item geometry for the lasso", () => {
  it("selects a text box, a comment and a highlight with any part in the loop (Q-A 19.2 line 5)", () => {
    expect(selectItems([text, note, hl], loop).map((i) => i.id)).toEqual(["text", "note", "hl"])
    // One word box of three is enough for a highlight.
    expect(selectItems([hl], [0, 90, 42, 90, 42, 120, 0, 120])).toEqual([hl])
    // A loop at the corner of the comment icon (150, 40 to 170, 60).
    expect(selectItems([note], [149, 39, 155, 39, 155, 45, 149, 45])).toEqual([note])
    // A loop that cuts through the middle of the text box, with no corner inside.
    expect(selectItems([text], [60, 0, 70, 0, 70, 200, 60, 200])).toEqual([text])
    expect(selectItems([text], [])).toEqual([])
  })
  it("selects nothing when the loop holds no item", () => {
    expect(selectItems([text, note, hl], [300, 300, 340, 300, 340, 340, 300, 340])).toEqual([])
    // Between the words of the highlight.
    expect(selectItems([hl], [41, 90, 49, 90, 49, 120, 41, 120])).toEqual([])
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
  it("keeps a text size outside 8 to 48 on a move, for a figure (Q-A 3:5.3)", () => {
    const move = { dx: 5, dy: 10, scale: 1, anchorX: 0, anchorY: 0 }
    const big: PageItem = { ...text, id: "big", size: 36, w: 400 } as PageItem
    const small: PageItem = { ...text, id: "small", size: 4.5, w: 60 } as PageItem
    expect(transformedFields(big, move)).toMatchObject({ x: 25, y: 40, size: 36 })
    expect(transformedFields(small, move)).toMatchObject({ size: 4.5 })
    // A resize may grow a small text, and may shrink a big one. The old limits still hold for the rest.
    expect(transformedFields(small, { ...move, scale: 2 })).toMatchObject({ size: 9 })
    expect(transformedFields(big, { ...move, scale: 0.5 })).toMatchObject({ size: 18 })
    expect(transformedFields(big, { ...move, scale: 100 })).toMatchObject({ size: 48 })
    expect(transformedFields(small, { ...move, scale: 0.01 })).toMatchObject({ size: 4.5 })
  })
})
