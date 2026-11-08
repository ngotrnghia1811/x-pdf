import { describe, expect, it } from "vitest"
import { insideShare, loopLength, MIN_LOOP_LENGTH, pointInLoop, SELECT_SHARE, selectStrokes } from "../src/ink/lasso-select"
import { makeStroke } from "../src/ink/stroke-model"
import type { FlatPoints } from "../src/ink/point-codec"

// Unit 2.2: which strokes a loop selects. All values are page units.

const stroke = (points: FlatPoints) => makeStroke({ tool: "pen", color: "#000000", width: 2, points, device: "A", time: 1 })

// A square loop from (x, y) with the side `size`.
const square = (x: number, y: number, size: number): FlatPoints => [x, y, x + size, y, x + size, y + size, x, y + size]

describe("point in loop", () => {
  it("tells inside from outside", () => {
    const loop = square(0, 0, 100)
    expect(pointInLoop(loop, 50, 50)).toBe(true)
    expect(pointInLoop(loop, 150, 50)).toBe(false)
    expect(pointInLoop(loop, 50, -1)).toBe(false)
  })

  it("closes an open loop with a straight line from the end to the start", () => {
    // Three sides of a square. The closing line is the fourth side.
    const open: FlatPoints = [0, 0, 100, 0, 100, 100, 0, 100]
    expect(pointInLoop(open, 10, 50)).toBe(true)
  })

  it("leaves a concave notch out", () => {
    // A "U" shape: the notch from the top is outside.
    const u: FlatPoints = [0, 0, 30, 0, 30, 60, 70, 60, 70, 0, 100, 0, 100, 100, 0, 100]
    expect(pointInLoop(u, 15, 30)).toBe(true)
    expect(pointInLoop(u, 50, 30)).toBe(false)
    expect(pointInLoop(u, 50, 80)).toBe(true)
  })

  it("follows the even-odd rule for a loop that crosses itself", () => {
    // A bow tie: two triangles that touch in the middle.
    const bow: FlatPoints = [0, 0, 100, 100, 100, 0, 0, 100]
    expect(pointInLoop(bow, 90, 50)).toBe(true)
    expect(pointInLoop(bow, 10, 50)).toBe(true)
    expect(pointInLoop(bow, 50, 10)).toBe(false)
    expect(pointInLoop(bow, 50, 90)).toBe(false)
  })

  it("gives a loop that winds twice a hole (even-odd, not non-zero)", () => {
    // A big square, then a small square inside it in the same direction.
    const twice: FlatPoints = [0, 0, 100, 0, 100, 100, 0, 100, 0, 0, 25, 25, 75, 25, 75, 75, 25, 75, 25, 25]
    expect(pointInLoop(twice, 10, 50)).toBe(true)
    expect(pointInLoop(twice, 50, 50)).toBe(false)
  })
})

describe("share of a path inside the loop", () => {
  const loop = square(0, 0, 100)

  it("is 1 inside, 0 outside", () => {
    expect(insideShare([10, 50, 90, 50], loop)).toBe(1)
    expect(insideShare([110, 50, 190, 50], loop)).toBe(0)
  })

  it("measures by the length of the path and not by the count of points", () => {
    // 3 of 4 points are inside, but a long segment runs outside: 90 of 990 units are inside.
    const path: FlatPoints = [10, 50, 12, 50, 14, 50, 1000, 50]
    expect(insideShare(path, loop)).toBeCloseTo(90 / 990, 1)
    // The same path with many points on the outside part gives the same share.
    const dense: FlatPoints = [10, 50, 12, 50, 14, 50]
    for (let x = 100; x <= 1000; x += 10) dense.push(x, 50)
    expect(insideShare(dense, loop)).toBeCloseTo(90 / 990, 1)
  })

  it("is about the part of the path that lies inside", () => {
    // 100 of 200 units inside.
    expect(insideShare([0, 50, 200, 50], loop)).toBeCloseTo(0.5, 1)
    expect(insideShare([50, 50, 150, 50], loop)).toBeCloseTo(0.5, 1)
  })

  it("handles a dot and an empty path", () => {
    expect(insideShare([50, 50], loop)).toBe(1)
    expect(insideShare([150, 50], loop)).toBe(0)
    expect(insideShare([50, 50, 50, 50], loop)).toBe(1)
    expect(insideShare([], loop)).toBe(0)
  })

  it("gives 0 for a loop with fewer than 3 points", () => {
    expect(insideShare([10, 10, 20, 20], [0, 0, 100, 100])).toBe(0)
  })
})

describe("select strokes", () => {
  const loop = square(100, 100, 200)

  it("selects a stroke inside and leaves a stroke outside", () => {
    const inside = stroke([120, 150, 280, 150])
    const outside = stroke([320, 150, 480, 150])
    expect(selectStrokes([inside, outside], loop)).toEqual([inside])
  })

  it("selects a stroke with more than half of its length inside", () => {
    // 70% inside: 140 of 200 units.
    const mostly = stroke([160, 200, 360, 200])
    // 30% inside: 60 of 200 units.
    const little = stroke([240, 250, 440, 250])
    expect(SELECT_SHARE).toBe(0.5)
    expect(selectStrokes([mostly], loop)).toEqual([mostly])
    expect(selectStrokes([little], loop)).toEqual([])
  })

  it("does not select a stroke that is exactly half inside, and selects 55%", () => {
    // The loop spans x from 100 to 300. Half of this stroke is inside.
    const half = stroke([200, 200, 400, 200])
    // 110 of 200 units inside.
    const over = stroke([190, 200, 390, 200])
    expect(selectStrokes([half], loop)).toHaveLength(0)
    expect(selectStrokes([over], loop)).toHaveLength(1)
  })

  it("selects with a concave loop and with a loop that crosses itself", () => {
    const u: FlatPoints = [0, 0, 30, 0, 30, 60, 70, 60, 70, 0, 100, 0, 100, 100, 0, 100]
    const inNotch = stroke([40, 10, 60, 10, 60, 50, 40, 50])
    const inArm = stroke([5, 10, 25, 10, 25, 50])
    expect(selectStrokes([inNotch, inArm], u)).toEqual([inArm])
    const bow: FlatPoints = [0, 0, 100, 100, 100, 0, 0, 100]
    const side = stroke([85, 40, 95, 60])
    const top = stroke([40, 5, 60, 5])
    expect(selectStrokes([side, top], bow)).toEqual([side])
  })

  it("selects a dot inside the loop", () => {
    const dot = stroke([150, 150])
    expect(selectStrokes([dot], loop)).toEqual([dot])
  })

  it("returns nothing for a loop with fewer than 3 points", () => {
    expect(selectStrokes([stroke([10, 10, 20, 20])], [0, 0, 100, 100])).toEqual([])
  })

  it("keeps the order of the strokes", () => {
    const a = stroke([120, 120, 130, 130])
    const b = stroke([140, 140, 150, 150])
    const c = stroke([160, 160, 170, 170])
    expect(selectStrokes([a, b, c], loop)).toEqual([a, b, c])
  })

  it("runs fast on a page of 300 strokes of 100 points and a loop of 200 points", () => {
    const strokes = Array.from({ length: 300 }, (_, i) => {
      const points: number[] = []
      for (let p = 0; p < 100; p++) points.push(20 + (i % 20) * 25 + p * 0.2, 20 + Math.floor(i / 20) * 40 + Math.sin(p / 8) * 8)
      return stroke(points)
    })
    const loopPoints: number[] = []
    for (let p = 0; p < 200; p++) loopPoints.push(250 + Math.cos((p / 200) * Math.PI * 2) * 200, 250 + Math.sin((p / 200) * Math.PI * 2) * 200)
    const start = performance.now()
    const picked = selectStrokes(strokes, loopPoints)
    const elapsed = performance.now() - start
    expect(picked.length).toBeGreaterThan(0)
    expect(picked.length).toBeLessThan(300)
    // WHY a loose limit: the iPad mini 5 is several times slower than this machine.
    expect(elapsed).toBeLessThan(300)
  })
})

describe("loop length", () => {
  it("adds the segments", () => {
    expect(loopLength([0, 0, 30, 40, 30, 80])).toBeCloseTo(90)
    expect(loopLength([5, 5])).toBe(0)
  })

  it("names a minimum for a tap", () => {
    expect(MIN_LOOP_LENGTH).toBeGreaterThan(0)
  })
})
