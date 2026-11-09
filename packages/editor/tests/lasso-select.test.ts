import { describe, expect, it } from "vitest"
import { boxTouchesLoop, crossesLoop, loopLength, MIN_LOOP_LENGTH, pathTouchesLoop, pointInLoop, segmentsCross, selectStrokes } from "../src/ink/lasso-select"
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

describe("segments and the loop line", () => {
  it("finds a crossing, a touch and a miss", () => {
    expect(segmentsCross(0, 0, 10, 10, 0, 10, 10, 0)).toBe(true)
    expect(segmentsCross(0, 0, 10, 0, 10, 0, 20, 0)).toBe(true)
    expect(segmentsCross(0, 0, 10, 0, 5, 0, 5, 9)).toBe(true)
    expect(segmentsCross(0, 0, 10, 0, 11, 0, 20, 0)).toBe(false)
    expect(segmentsCross(0, 0, 10, 0, 0, 5, 10, 5)).toBe(false)
  })

  it("tests the closing side of the loop too", () => {
    // Three sides of a square. The closing side runs from (0, 100) to (0, 0).
    const open: FlatPoints = [0, 0, 100, 0, 100, 100, 0, 100]
    expect(crossesLoop(open, -20, 50, 20, 50)).toBe(true)
    expect(crossesLoop(open, -20, 150, 20, 150)).toBe(false)
  })
})

describe("a path that touches the loop", () => {
  const loop = square(0, 0, 100)

  it("is true when a point is inside", () => {
    expect(pathTouchesLoop([10, 50, 90, 50], loop)).toBe(true)
    expect(pathTouchesLoop([90, 50, 400, 50], loop)).toBe(true)
  })

  it("is true when a segment crosses the loop line and no point is inside", () => {
    expect(pathTouchesLoop([-50, 50, 150, 50], loop)).toBe(true)
  })

  it("is false outside the loop", () => {
    expect(pathTouchesLoop([110, 50, 190, 50], loop)).toBe(false)
    expect(pathTouchesLoop([-50, 150, 150, 150], loop)).toBe(false)
  })

  it("handles a dot and an empty path", () => {
    expect(pathTouchesLoop([50, 50], loop)).toBe(true)
    expect(pathTouchesLoop([150, 50], loop)).toBe(false)
    expect(pathTouchesLoop([50, 50, 50, 50], loop)).toBe(true)
    expect(pathTouchesLoop([], loop)).toBe(false)
  })

  it("is false for a loop with fewer than 3 points", () => {
    expect(pathTouchesLoop([10, 10, 20, 20], [0, 0, 100, 100])).toBe(false)
  })
})

describe("a box that touches the loop", () => {
  const loop = square(100, 100, 100)

  it("is true when a corner is inside", () => {
    expect(boxTouchesLoop({ minX: 150, minY: 150, maxX: 400, maxY: 400 }, loop)).toBe(true)
  })

  it("is true when the loop lies inside a big box", () => {
    expect(boxTouchesLoop({ minX: 0, minY: 0, maxX: 500, maxY: 500 }, loop)).toBe(true)
  })

  it("is true when the loop line cuts through the box and no corner is inside", () => {
    // A wide, thin box through the middle of the loop: only the sides cross.
    expect(boxTouchesLoop({ minX: 0, minY: 140, maxX: 500, maxY: 160 }, loop)).toBe(true)
  })

  it("is false for a box next to the loop, and for a loop with no box in it", () => {
    expect(boxTouchesLoop({ minX: 210, minY: 100, maxX: 300, maxY: 200 }, loop)).toBe(false)
    expect(boxTouchesLoop({ minX: 0, minY: 0, maxX: 50, maxY: 50 }, loop)).toBe(false)
    expect(boxTouchesLoop({ minX: 0, minY: 0, maxX: 500, maxY: 500 }, [10, 10, 20, 20])).toBe(false)
  })
})

describe("select strokes", () => {
  const loop = square(100, 100, 200)

  it("selects a stroke inside and leaves a stroke outside", () => {
    const inside = stroke([120, 150, 280, 150])
    const outside = stroke([320, 150, 480, 150])
    expect(selectStrokes([inside, outside], loop)).toEqual([inside])
  })

  it("selects a long line when only one end lies inside the loop", () => {
    // Q-A 19.2 line 5: the old rule needed half of the length inside.
    const longLine = stroke([280, 200, 1000, 200])
    expect(selectStrokes([longLine], loop)).toEqual([longLine])
  })

  it("selects a line that the loop line crosses with no point inside", () => {
    const across = stroke([0, 200, 400, 200])
    expect(selectStrokes([across], loop)).toEqual([across])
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

  it("selects nothing when the loop holds nothing", () => {
    const far = stroke([500, 500, 600, 600])
    const near = stroke([310, 150, 400, 150])
    expect(selectStrokes([far, near], loop)).toEqual([])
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
