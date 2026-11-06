import { describe, expect, it } from "vitest"
import { splitStroke, sweepHitsStroke } from "../src/ink/eraser"
import { decodePoints, encodePoints } from "../src/ink/point-codec"
import { outlineOptions, strokeOutline } from "../src/ink/stroke-outline"
import { MULTI_TAP_GAP_MS, TwoFingerTaps, type TapAction } from "../src/input/two-finger-taps"
import { canvasScale, layoutPages, MAX_CANVAS_PIXELS, pagesToRender } from "../src/viewer/layout"

describe("point encoding", () => {
  it("gives the same points back, rounded to 0.01", () => {
    const points = [0, 0, 10.123, 20.456, 595.28, 841.89, -3.005, 1e4, 12.5, -0.01]
    const back = decodePoints(encodePoints(points))
    expect(back.length).toBe(points.length)
    back.forEach((value, i) => expect(Math.abs(value - (points[i] as number))).toBeLessThanOrEqual(0.005 + 1e-9))
  })

  it("keeps random strokes within 0.005 and uses about 2 bytes a number", () => {
    let x = 300
    let y = 400
    const points: number[] = []
    for (let i = 0; i < 2000; i++) {
      x += (Math.random() - 0.5) * 6
      y += (Math.random() - 0.5) * 6
      points.push(x, y)
    }
    const bytes = encodePoints(points)
    const back = decodePoints(bytes)
    back.forEach((value, i) => expect(Math.abs(value - (points[i] as number))).toBeLessThanOrEqual(0.005 + 1e-9))
    expect(bytes.length / points.length).toBeLessThan(2.5)
  })

  it("refuses data that is cut off", () => {
    const bytes = encodePoints([1000, 1000])
    expect(() => decodePoints(bytes.slice(0, bytes.length - 1))).toThrow()
  })
})

describe("stroke outline", () => {
  it("uses options for even width", () => {
    const options = outlineOptions(3, true)
    expect(options.thinning).toBe(0)
    expect(options.simulatePressure).toBe(false)
    expect(options.size).toBe(3)
  })

  it("has the same width at a slow part and a fast part of the line", () => {
    // Slow part: points 0.5 apart. Fast part: points 8 apart.
    const points: number[] = []
    for (let x = 0; x <= 50; x += 0.5) points.push(x, 100)
    for (let x = 58; x <= 300; x += 8) points.push(x, 100)
    const outline = strokeOutline(points, 4, true)
    const widthAt = (x: number): number => {
      const ys = outline.filter((p) => Math.abs((p[0] as number) - x) < 6).map((p) => p[1] as number)
      return Math.max(...ys) - Math.min(...ys)
    }
    expect(widthAt(25)).toBeGreaterThan(3.5)
    expect(widthAt(25)).toBeLessThan(4.5)
    expect(Math.abs(widthAt(200) - widthAt(25))).toBeLessThan(0.5)
  })
})

describe("eraser", () => {
  const line = [0, 0, 100, 0]
  it("hits a stroke that the sweep crosses", () => {
    expect(sweepHitsStroke(line, 2, { ax: 50, ay: -20, bx: 50, by: 20, radius: 1 })).toBe(true)
  })
  it("hits a stroke within the radius plus half the width", () => {
    expect(sweepHitsStroke(line, 2, { ax: 50, ay: 5, bx: 60, by: 5, radius: 4.1 })).toBe(true)
    expect(sweepHitsStroke(line, 2, { ax: 50, ay: 6, bx: 60, by: 6, radius: 4 })).toBe(false)
  })
  it("cuts one long segment into two pieces", () => {
    const pieces = splitStroke(line, 2, { ax: 50, ay: -20, bx: 50, by: 20, radius: 3 })
    expect(pieces).not.toBeNull()
    expect(pieces?.length).toBe(2)
    const [left, right] = pieces as number[][]
    expect(Math.max(...(left as number[]).filter((_, i) => i % 2 === 0))).toBeLessThan(47)
    expect(Math.min(...(right as number[]).filter((_, i) => i % 2 === 0))).toBeGreaterThan(53)
    expect(left?.[0]).toBe(0)
    expect(right?.[right.length - 2]).toBe(100)
  })
  it("gives null when the sweep misses, and no pieces when it covers all", () => {
    expect(splitStroke(line, 2, { ax: 0, ay: 50, bx: 100, by: 50, radius: 3 })).toBeNull()
    expect(splitStroke([10, 0, 12, 0], 2, { ax: 11, ay: 0, bx: 11, by: 0, radius: 5 })).toEqual([])
  })
})

describe("two-finger taps", () => {
  function setup() {
    const actions: TapAction[] = []
    const taps = new TwoFingerTaps((a) => actions.push(a))
    const tap = (start: number, fingers = 2, duration = 80, move = 0): void => {
      for (let f = 0; f < fingers; f++) taps.pointerDown(f + 1, 100 + f * 50, 100, start + f * 10)
      for (let f = 0; f < fingers; f++) taps.pointerMove(f + 1, 100 + f * 50 + move, 100)
      for (let f = 0; f < fingers; f++) taps.pointerUp(f + 1, start + duration + f * 5)
    }
    return { actions, taps, tap }
  }

  it("gives undo after the wait for a double tap", () => {
    const { actions, taps, tap } = setup()
    tap(0)
    tap(300)
    expect(actions).toEqual([])
    const deadline = taps.deadline()
    expect(deadline).toBe(300 + 85 + MULTI_TAP_GAP_MS)
    taps.tick((deadline as number) - 1)
    expect(actions).toEqual([])
    taps.tick(deadline as number)
    expect(actions).toEqual(["undo"])
    taps.tick((deadline as number) + 1000)
    expect(actions).toEqual(["undo"])
  })

  it("gives redo for a triple tap and no undo", () => {
    const { actions, taps, tap } = setup()
    tap(0)
    tap(400)
    tap(800)
    expect(actions).toEqual(["redo"])
    expect(taps.deadline()).toBeNull()
  })

  it("accepts a gap of 440 ms (iPad mini 5) and splits at 460 ms", () => {
    const { actions, taps, tap } = setup()
    tap(0)
    tap(85 + 440)
    tap(85 + 440 + 85 + 440)
    expect(actions).toEqual(["redo"])
    const second = setup()
    second.tap(0)
    second.tap(85 + 460)
    second.taps.tick(10_000)
    expect(second.actions).toEqual([])
  })

  it("gives nothing for a slow tap, a moving tap, or one finger", () => {
    for (const variant of [{ duration: 400, move: 0, fingers: 2 }, { duration: 80, move: 30, fingers: 2 }, { duration: 80, move: 0, fingers: 1 }, { duration: 80, move: 0, fingers: 3 }]) {
      const { actions, taps, tap } = setup()
      tap(0, variant.fingers, variant.duration, variant.move)
      tap(300, variant.fingers, variant.duration, variant.move)
      taps.tick(10_000)
      expect(actions).toEqual([])
    }
  })

  it("keeps a double tap when a scroll comes next", () => {
    const { actions, taps, tap } = setup()
    tap(0)
    tap(300)
    taps.pointerDown(9, 0, 0, 500)
    taps.pointerMove(9, 0, 200)
    taps.pointerUp(9, 900)
    expect(actions).toEqual(["undo"])
  })
})

describe("layout", () => {
  const pages = [
    { width: 600, height: 800 },
    { width: 600, height: 800 },
    { width: 800, height: 600 },
  ]
  it("centers pages and scales positions", () => {
    const a = layoutPages(pages, 1, 500)
    const b = layoutPages(pages, 2, 500)
    expect(b.pages[1]?.y).toBeCloseTo((a.pages[1]?.y as number) * 2)
    expect(a.pages[0]?.x).toBeCloseTo((a.contentWidth - 600) / 2)
  })
  it("renders the visible pages and one more on each side", () => {
    const layout = layoutPages(pages, 1, 1000)
    expect(pagesToRender(layout, 0, 100)).toEqual([0, 1])
    expect(pagesToRender(layout, 900, 1000)).toEqual([0, 1, 2])
  })
  it("keeps a canvas under the iOS limit", () => {
    const page = { width: 600, height: 800 }
    const scale = canvasScale(page, 4, 2)
    expect(page.width * scale * page.height * scale).toBeLessThanOrEqual(MAX_CANVAS_PIXELS)
    expect(canvasScale(page, 1, 2)).toBe(2)
  })
})
