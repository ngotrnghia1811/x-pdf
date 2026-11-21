import { describe, expect, it } from "vitest"
import { lassoPick } from "../src/diagrams/hand-lasso"
import { BAR_GAP, barShift, rectsOverlap, type Rect } from "../src/diagrams/avoid-bar"
import { arrow, box, flatHand } from "./hand-items"

// Unit 4.9: the lasso picks every part that it touches, with the rule of a PDF
// page (Q-A 2:3.3 line 6).

// A loop of 300 by 200 around (150, 100) to (450, 300).
const loop = [150, 100, 450, 100, 450, 300, 150, 300]

describe("lasso over the elements of a diagram", () => {
  it("picks a box that lies inside the loop", () => {
    expect(lassoPick([box("in", 200, 150, 100, 50)], loop)).toEqual(["in"])
  })

  it("picks a box that the loop line crosses", () => {
    expect(lassoPick([box("cross", 100, 150, 100, 50)], loop)).toEqual(["cross"])
  })

  it("picks a box by its outline, so a small loop inside a big box picks nothing", () => {
    const small = [260, 160, 300, 160, 300, 200, 260, 200]
    expect(lassoPick([box("big", 100, 100, 400, 400)], small)).toEqual([])
  })

  it("does not pick a box outside the loop", () => {
    expect(lassoPick([box("out", 600, 600, 50, 50)], loop)).toEqual([])
  })

  it("picks a text by its box", () => {
    expect(lassoPick([box("text", 200, 150, 60, 20, "text")], loop)).toEqual(["text"])
  })

  it("picks an oval and a diamond by their outline", () => {
    expect(lassoPick([box("oval", 200, 150, 100, 60, "ellipse"), box("diamond", 300, 180, 100, 80, "diamond")], loop)).toEqual(["oval", "diamond"])
  })

  it("picks an arrow and a hand line by their path", () => {
    expect(lassoPick([arrow("arrow", 200, 200, 100, 0), flatHand("hand", 200, 400, 250)], loop)).toEqual(["arrow", "hand"])
  })

  it("does not pick an arrow that lies outside the loop", () => {
    expect(lassoPick([arrow("far", 600, 600, 100, 0)], loop)).toEqual([])
  })

  it("skips a deleted element and a locked element", () => {
    const items = [{ ...box("gone", 200, 150, 50, 50), isDeleted: true }, { ...box("locked", 260, 150, 50, 50), locked: true }, box("kept", 320, 150, 50, 50)]
    expect(lassoPick(items, loop)).toEqual(["kept"])
  })

  it("gives the ids in the order of the scene", () => {
    expect(lassoPick([box("b", 200, 150, 40, 40), box("a", 300, 150, 40, 40)], loop)).toEqual(["b", "a"])
  })
})

describe("the Excalidraw bar next to the floating toolbar", () => {
  const bar: Rect = { left: 100, top: 90, right: 600, bottom: 134 }

  it("does not move when there is no floating toolbar", () => {
    expect(barShift(bar, null)).toBe(0)
  })

  it("does not move when the floating toolbar lies below the bar", () => {
    expect(barShift(bar, { left: 300, top: 400, right: 500, bottom: 456 })).toBe(0)
  })

  it("does not move when the floating toolbar lies above the bar", () => {
    expect(barShift(bar, { left: 300, top: 20, right: 500, bottom: 90 })).toBe(0)
  })

  it("does not move when the floating toolbar is beside the bar", () => {
    expect(barShift(bar, { left: 700, top: 90, right: 900, bottom: 146 })).toBe(0)
  })

  it("moves the bar down below the floating toolbar, with a gap", () => {
    const cover: Rect = { left: 300, top: 70, right: 500, bottom: 126 }
    const shift = barShift(bar, cover)
    expect(shift).toBe(Math.ceil(126 + BAR_GAP - 90))
    expect(rectsOverlap({ ...bar, top: bar.top + shift, bottom: bar.bottom + shift }, cover)).toBe(false)
  })

  it("finds overlap only when both sides cross", () => {
    expect(rectsOverlap(bar, { left: 590, top: 100, right: 700, bottom: 120 })).toBe(true)
    expect(rectsOverlap(bar, { left: 600, top: 100, right: 700, bottom: 120 })).toBe(false)
  })
})
