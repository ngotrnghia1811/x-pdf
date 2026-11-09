import { describe, expect, it } from "vitest"
import {
  COPY_OFFSET,
  copyTransform,
  cornerAt,
  cornerPoint,
  cornerTarget,
  isIdentity,
  MIN_BOX,
  moveTransform,
  padBox,
  resizeTransform,
  selectionBounds,
  strokeBounds,
  transformBox,
  transformPoints,
  transformStroke,
  type Box,
} from "../src/ink/lasso-transform"
import { makeStroke, strokePoints } from "../src/ink/stroke-model"
import type { FlatPoints } from "../src/ink/point-codec"

// Unit 2.2: the math of move and resize. All values are page units.

const PAGE = { width: 600, height: 800 }
const stroke = (points: FlatPoints, width = 4) => makeStroke({ tool: "pen", color: "#000000", width, points, device: "A", time: 1 })

describe("bounds", () => {
  it("wraps the points and half the width", () => {
    expect(strokeBounds(stroke([100, 100, 200, 150], 10))).toEqual({ minX: 95, minY: 95, maxX: 205, maxY: 155 })
  })

  it("joins the strokes", () => {
    const box = selectionBounds([stroke([100, 100, 200, 150], 10), stroke([50, 300, 60, 310], 2)])
    expect(box).toEqual({ minX: 49, minY: 95, maxX: 205, maxY: 311 })
    expect(selectionBounds([])).toBeNull()
  })
})

describe("padded box for a thin item (Q-A 19.2 line 6)", () => {
  it("grows a flat box to the minimum and keeps its center", () => {
    const line: Box = { minX: 100, minY: 300, maxX: 300, maxY: 300 }
    expect(padBox(line, 44)).toEqual({ minX: 100, minY: 278, maxX: 300, maxY: 322 })
  })

  it("grows both sides of a dot", () => {
    expect(padBox({ minX: 50, minY: 60, maxX: 54, maxY: 64 }, 44)).toEqual({ minX: 30, minY: 40, maxX: 74, maxY: 84 })
  })

  it("grows a tall box in width only", () => {
    expect(padBox({ minX: 100, minY: 100, maxX: 100, maxY: 400 }, 44)).toEqual({ minX: 78, minY: 100, maxX: 122, maxY: 400 })
  })

  it("leaves a big box as it is", () => {
    const big: Box = { minX: 10, minY: 20, maxX: 200, maxY: 120 }
    expect(padBox(big, 44)).toEqual(big)
  })
})

describe("resize of a thin item", () => {
  const line: Box = { minX: 100, minY: 300, maxX: 300, maxY: 300 }

  it("moves the real corner by the distance of the pointer, not to the pointer", () => {
    // The finger holds the padded corner, 22 units below the real corner.
    const target = cornerTarget(line, "se", { x: 300, y: 322 }, { x: 340, y: 322 })
    expect(target).toEqual({ x: 340, y: 300 })
    expect(cornerTarget(line, "nw", { x: 100, y: 278 }, { x: 100, y: 278 })).toEqual({ x: 100, y: 300 })
  })

  it("scales the length of a zero-height line and keeps the height at zero", () => {
    const t = resizeTransform(line, "se", cornerTarget(line, "se", { x: 300, y: 322 }, { x: 340, y: 322 }), PAGE)
    expect(t.scale).toBeCloseTo(1.2, 5)
    const next = transformBox(line, t)
    expect(next).toMatchObject({ minX: 100, minY: 300, maxY: 300 })
    expect(next.maxX).toBeCloseTo(340)
    expect(next.maxY - next.minY).toBe(0)
  })

  it("ignores a pointer that moves straight up or down", () => {
    const t = resizeTransform(line, "se", cornerTarget(line, "se", { x: 300, y: 322 }, { x: 300, y: 500 }), PAGE)
    expect(t.scale).toBeCloseTo(1, 5)
  })

  it("scales a vertical line from the top corner", () => {
    const tall: Box = { minX: 200, minY: 100, maxX: 200, maxY: 300 }
    const t = resizeTransform(tall, "sw", cornerTarget(tall, "sw", { x: 178, y: 300 }, { x: 178, y: 250 }), PAGE)
    expect(t.scale).toBeCloseTo(0.75, 5)
    const next = transformBox(tall, t)
    expect(next.minX).toBe(200)
    expect(next.maxX).toBe(200)
    expect(next.minY).toBeCloseTo(100)
    expect(next.maxY).toBeCloseTo(250)
  })

  it("keeps the minimum length of a flat line", () => {
    const t = resizeTransform(line, "se", { x: 0, y: 300 }, PAGE)
    expect(transformBox(line, t).maxX - transformBox(line, t).minX).toBeCloseTo(MIN_BOX)
  })
})

describe("move", () => {
  const box: Box = { minX: 100, minY: 100, maxX: 200, maxY: 150 }

  it("moves by the offset", () => {
    expect(moveTransform(box, 30, -20, PAGE)).toMatchObject({ scale: 1, dx: 30, dy: -20 })
  })

  it("stops at the edges of the page", () => {
    expect(moveTransform(box, 1000, 1000, PAGE)).toMatchObject({ dx: 400, dy: 650 })
    expect(moveTransform(box, -1000, -1000, PAGE)).toMatchObject({ dx: -100, dy: -100 })
  })

  it("lets a box that is already outside stay, and moves it no further out", () => {
    const outside: Box = { minX: -10, minY: 100, maxX: 50, maxY: 150 }
    expect(moveTransform(outside, -20, 0, PAGE).dx).toBe(0)
    expect(moveTransform(outside, 20, 0, PAGE).dx).toBe(20)
    const wide: Box = { minX: -50, minY: 0, maxX: 700, maxY: 50 }
    expect(moveTransform(wide, 30, 0, PAGE).dx).toBe(0)
  })

  it("moves the points and keeps the width", () => {
    const original = stroke([100, 100, 200, 150], 6)
    const moved = transformStroke(original, moveTransform(strokeBounds(original), 25, 10, PAGE))
    expect(strokePoints(moved).map((v) => Math.round(v))).toEqual([125, 110, 225, 160])
    expect(moved.width).toBe(6)
    expect(moved.id).not.toBe(original.id)
    expect(moved.dev).toBe(original.dev)
    expect(moved.color).toBe(original.color)
  })
})

describe("resize", () => {
  const box: Box = { minX: 100, minY: 100, maxX: 200, maxY: 150 }

  it("keeps the opposite corner and the proportions", () => {
    const t = resizeTransform(box, "se", { x: 300, y: 200 }, PAGE)
    expect(t.scale).toBeCloseTo(2, 5)
    const next = transformBox(box, t)
    expect(next.minX).toBeCloseTo(100)
    expect(next.minY).toBeCloseTo(100)
    expect(next.maxX).toBeCloseTo(300)
    expect(next.maxY).toBeCloseTo(200)
    expect((next.maxX - next.minX) / (next.maxY - next.minY)).toBeCloseTo((box.maxX - box.minX) / (box.maxY - box.minY), 5)
  })

  it("projects a pointer off the diagonal on the diagonal", () => {
    const t = resizeTransform(box, "se", { x: 300, y: 150 }, PAGE)
    // (200, 50) projected on (100, 50): (20000 + 2500) / 12500 = 1.8
    expect(t.scale).toBeCloseTo(1.8, 5)
  })

  it("works from each corner with its opposite corner fixed", () => {
    for (const corner of ["nw", "ne", "se", "sw"] as const) {
      const dragged = cornerPoint(box, corner)
      const fixed = cornerPoint(box, corner === "nw" ? "se" : corner === "ne" ? "sw" : corner === "se" ? "nw" : "ne")
      // Drag the corner half way to the fixed corner.
      const target = { x: (dragged.x + fixed.x) / 2, y: (dragged.y + fixed.y) / 2 }
      const t = resizeTransform(box, corner, target, PAGE)
      expect(t.scale).toBeCloseTo(0.5, 5)
      const next = transformBox(box, t)
      const stays = cornerPoint(next, corner === "nw" ? "se" : corner === "ne" ? "sw" : corner === "se" ? "nw" : "ne")
      expect(stays.x).toBeCloseTo(fixed.x)
      expect(stays.y).toBeCloseTo(fixed.y)
    }
  })

  it("keeps a minimum size", () => {
    const t = resizeTransform(box, "se", { x: 100, y: 100 }, PAGE)
    const next = transformBox(box, t)
    expect(Math.max(next.maxX - next.minX, next.maxY - next.minY)).toBeCloseTo(MIN_BOX)
    // A pointer past the opposite corner (a flip) gives the minimum, not a mirror.
    const flip = resizeTransform(box, "se", { x: 20, y: 20 }, PAGE)
    expect(flip.scale).toBeGreaterThan(0)
    expect(Math.max(transformBox(box, flip).maxX - transformBox(box, flip).minX, 0)).toBeCloseTo(MIN_BOX)
  })

  it("keeps the box inside the page", () => {
    const t = resizeTransform(box, "se", { x: 5000, y: 5000 }, PAGE)
    const next = transformBox(box, t)
    expect(next.maxX).toBeLessThanOrEqual(PAGE.width + 1e-6)
    expect(next.maxY).toBeLessThanOrEqual(PAGE.height + 1e-6)
    expect(t.scale).toBeGreaterThan(1)
    const up = resizeTransform(box, "nw", { x: -5000, y: -5000 }, PAGE)
    const upBox = transformBox(box, up)
    expect(upBox.minX).toBeGreaterThanOrEqual(-1e-6)
    expect(upBox.minY).toBeGreaterThanOrEqual(-1e-6)
  })

  it("scales the width with the points, so the ink looks like a zoom of itself", () => {
    const original = stroke([100, 100, 200, 100], 4)
    const bounds = strokeBounds(original)
    // The box is 104 by 4 (width 4 around the points).
    const t = resizeTransform(bounds, "se", { x: bounds.minX + (bounds.maxX - bounds.minX) * 2, y: bounds.minY + (bounds.maxY - bounds.minY) * 2 }, PAGE)
    const scaled = transformStroke(original, t)
    expect(scaled.width).toBeCloseTo(8, 5)
    // The new bounds equal the box that the preview drew.
    const after = strokeBounds(scaled)
    const preview = transformBox(bounds, t)
    expect(after.minX).toBeCloseTo(preview.minX, 4)
    expect(after.maxX).toBeCloseTo(preview.maxX, 4)
    expect(after.minY).toBeCloseTo(preview.minY, 4)
    expect(after.maxY).toBeCloseTo(preview.maxY, 4)
  })

  it("does not fail on a box with no size", () => {
    const dot: Box = { minX: 50, minY: 50, maxX: 50, maxY: 50 }
    expect(isIdentity(resizeTransform(dot, "se", { x: 100, y: 100 }, PAGE))).toBe(true)
  })
})

describe("copy", () => {
  it("places the copy 16 units right and down", () => {
    const t = copyTransform({ minX: 100, minY: 100, maxX: 200, maxY: 150 }, PAGE)
    expect(t).toMatchObject({ scale: 1, dx: COPY_OFFSET, dy: COPY_OFFSET })
  })

  it("keeps the copy inside the page", () => {
    // The box touches the right edge: the copy goes left. It touches the bottom: up.
    const t = copyTransform({ minX: 500, minY: 740, maxX: 600, maxY: 800 }, PAGE)
    expect(t.dx).toBe(-COPY_OFFSET)
    expect(t.dy).toBe(-COPY_OFFSET)
    const near = copyTransform({ minX: 500, minY: 700, maxX: 590, maxY: 790 }, PAGE)
    expect(near.dx).toBe(10)
    expect(near.dy).toBe(10)
  })
})

describe("points and corners", () => {
  it("applies scale about the anchor, then the move", () => {
    const out = transformPoints([10, 10, 20, 30], { scale: 2, anchorX: 10, anchorY: 10, dx: 5, dy: -5 })
    expect(out).toEqual([15, 5, 35, 45])
  })

  it("finds the nearest corner within the reach", () => {
    const box: Box = { minX: 100, minY: 100, maxX: 200, maxY: 150 }
    expect(cornerAt(box, 102, 99, 24)).toBe("nw")
    expect(cornerAt(box, 205, 155, 24)).toBe("se")
    expect(cornerAt(box, 150, 125, 24)).toBeNull()
  })
})
