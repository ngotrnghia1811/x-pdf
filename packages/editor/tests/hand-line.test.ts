import { describe, expect, it } from "vitest"
import { EVEN_PRESSURE, HAND_HIGHLIGHT_OPACITY, PAGE_UNIT, STROKE_FACTOR, freedrawItem, handItem, handWidth, isHandLine, itemPoints, shownWidth, strokeWidthFor, touched } from "../src/diagrams/hand-line"
import { box, hand, stamp } from "./hand-items"

// Unit 4.9: the hand line of a diagram. The width on the screen of a saved
// line must match the width of the live line (Q-A 2:3.3 line 2).

describe("size mapping", () => {
  it("shows a pen width of one page unit as 4/3 of a CSS pixel", () => {
    expect(PAGE_UNIT).toBeCloseTo(4 / 3, 12)
    expect(handWidth(2)).toBeCloseTo(8 / 3, 12)
  })

  it("makes a strokeWidth whose drawn width equals the live width", () => {
    for (const width of [0.4, 2, 5, 8, 12, 30]) {
      const item = hand("w", [0, 0, 10, 0], strokeWidthFor(width))
      // The rounding of strokeWidth to 3 digits is the only error.
      expect(Math.abs(shownWidth(item) - handWidth(width))).toBeLessThan(0.01)
    }
  })

  it("uses the factor of an even pressure of 0.55", () => {
    // 2 * 4.25 * easeOutSine(0.5 + 0.6 * (0.55 - 0.5)) = 2 * 4.25 * sin(0.53 * pi / 2)
    expect(STROKE_FACTOR).toBeCloseTo(2 * 4.25 * Math.sin((0.53 * Math.PI) / 2), 2)
  })
})

describe("freedraw element of a stroke", () => {
  it("holds the points as an offset from the first point", () => {
    const item = freedrawItem([10, 20, 15, 22, 30, 40], stamp("a"), { color: "#112233", strokeWidth: 1.5, opacity: 100 })
    expect(item?.type).toBe("freedraw")
    expect([item?.x, item?.y]).toEqual([10, 20])
    expect(item?.points).toEqual([
      [0, 0],
      [5, 2],
      [20, 20],
    ])
    expect([item?.width, item?.height]).toEqual([20, 20])
  })

  it("gives every point the same pressure and never simulates it", () => {
    const item = freedrawItem([0, 0, 1, 1, 2, 3, 4, 4], stamp("a"), { color: "#000000", strokeWidth: 1, opacity: 100 })
    expect(item?.simulatePressure).toBe(false)
    expect(item?.pressures).toEqual([EVEN_PRESSURE, EVEN_PRESSURE, EVEN_PRESSURE, EVEN_PRESSURE])
  })

  it("sets a plain look: no fill, no roughness, version 1", () => {
    const item = freedrawItem([0, 0, 5, 5], stamp("a"), { color: "#ff0000", strokeWidth: 2, opacity: 100 })
    expect(item).toMatchObject({ roughness: 0, backgroundColor: "transparent", strokeColor: "#ff0000", strokeWidth: 2, opacity: 100, version: 1, isDeleted: false, locked: false, angle: 0 })
    expect(item?.lastCommittedPoint).toEqual([5, 5])
  })

  it("returns null for no point", () => {
    expect(freedrawItem([], stamp("a"), { color: "#000000", strokeWidth: 1, opacity: 100 })).toBeNull()
  })

  it("keeps the group and the pressure of the line that it came from", () => {
    const like = { groupIds: ["g1"], frameId: "f1", simulatePressure: false, pressures: [0.7, 0.7] }
    const item = freedrawItem([0, 0, 4, 4], stamp("a"), { color: "#000000", strokeWidth: 1, opacity: 40 }, like)
    expect(item?.groupIds).toEqual(["g1"])
    expect(item?.frameId).toBe("f1")
    expect(item?.pressures).toEqual([0.7, 0.7])
    expect(item?.opacity).toBe(40)
  })

  it("keeps a simulated pressure of the line that it came from", () => {
    const like = { groupIds: [], frameId: null, simulatePressure: true, pressures: [] }
    const item = freedrawItem([0, 0, 4, 4], stamp("a"), { color: "#000000", strokeWidth: 1, opacity: 100 }, like)
    expect(item?.simulatePressure).toBe(true)
    expect(item?.pressures).toEqual([])
  })
})

describe("element of a pen or highlighter stroke", () => {
  it("makes a pen line at opacity 100 with the mapped strokeWidth", () => {
    const item = handItem([0, 0, 10, 0], { tool: "pen", color: "#1f4fbf", width: 2 }, stamp("a"))
    expect(item?.opacity).toBe(100)
    expect(item?.strokeWidth).toBe(strokeWidthFor(2))
    expect(item?.strokeColor).toBe("#1f4fbf")
  })

  it("makes a highlighter line at opacity 40", () => {
    const item = handItem([0, 0, 10, 0], { tool: "highlighter", color: "#ffd43b", width: 12 }, stamp("a"))
    expect(HAND_HIGHLIGHT_OPACITY).toBe(40)
    expect(item?.opacity).toBe(40)
    expect(item?.strokeWidth).toBe(strokeWidthFor(12))
  })
})

describe("what counts as a hand line", () => {
  it("counts every freedraw element that is not deleted", () => {
    expect(isHandLine(hand("a", [0, 0, 5, 5]))).toBe(true)
    expect(isHandLine({ type: "freedraw", isDeleted: true })).toBe(false)
  })

  it("never counts a box, an arrow, a line or a text", () => {
    for (const type of ["rectangle", "ellipse", "diamond", "arrow", "line", "text", "image", "frame"]) {
      expect(isHandLine({ type, isDeleted: false })).toBe(false)
    }
    expect(isHandLine(box("b", 0, 0, 10, 10))).toBe(false)
  })
})

describe("points of an element in the scene", () => {
  it("adds the place of the element to each point", () => {
    expect(itemPoints(hand("a", [10, 20, 15, 22]))).toEqual([10, 20, 15, 22])
  })

  it("turns the points around the middle of their bounds", () => {
    const item = { ...hand("a", [0, 0, 10, 0]), angle: Math.PI / 2 }
    const points = itemPoints(item)
    // The middle is (5, 0). A quarter turn puts the ends above and below it.
    expect(points[0]).toBeCloseTo(5, 9)
    expect(points[1]).toBeCloseTo(-5, 9)
    expect(points[2]).toBeCloseTo(5, 9)
    expect(points[3]).toBeCloseTo(5, 9)
  })

  it("gives no point for an element with no points", () => {
    expect(itemPoints({ x: 0, y: 0, angle: 0 })).toEqual([])
  })
})

describe("a changed element", () => {
  it("grows the version and takes the new nonce and time", () => {
    const item = hand("a", [0, 0, 5, 5])
    const next = touched(item, { isDeleted: true }, { nonce: 99, now: 123 })
    expect(next).toMatchObject({ isDeleted: true, version: item.version + 1, versionNonce: 99, updated: 123 })
    expect(item.isDeleted).toBe(false)
  })
})
