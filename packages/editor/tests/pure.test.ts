import { describe, expect, it } from "vitest"
import { splitStroke, sweepHitsStroke } from "../src/ink/eraser"
import { decodePoints, encodePoints } from "../src/ink/point-codec"
import { outlineOptions, strokeOutline } from "../src/ink/stroke-outline"
import { FingerTaps, type TapAction } from "../src/input/finger-taps"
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
  // `result` is what the undo or the redo reports: true when it changed something.
  function setup(result: (action: TapAction) => boolean = () => true) {
    const actions: TapAction[] = []
    const times: number[] = []
    let now = 0
    const taps = new FingerTaps((a) => {
      actions.push(a)
      times.push(now)
      return result(a)
    })
    const tap = (start: number, fingers = 2, duration = 80, move = 0): void => {
      for (let f = 0; f < fingers; f++) taps.pointerDown(f + 1, 100 + f * 50, 100, start + f * 10)
      for (let f = 0; f < fingers; f++) taps.pointerMove(f + 1, 100 + f * 50 + move, 100)
      for (let f = 0; f < fingers; f++) {
        now = start + duration + f * 5
        taps.pointerUp(f + 1, now)
      }
    }
    return { actions, times, taps, tap }
  }

  it("gives undo at once on the second tap, with no wait (Q-A 19.2 line 1)", () => {
    const { actions, times, tap } = setup()
    tap(0)
    expect(actions).toEqual([])
    tap(300)
    expect(actions).toEqual(["undo"])
    // The undo comes at the time when the last finger of the second tap lifts.
    expect(times).toEqual([300 + 80 + 5])
  })

  it("gives undo only once for a double tap, also after a long wait", () => {
    const { actions, tap } = setup()
    tap(0)
    tap(300)
    tap(5000)
    expect(actions).toEqual(["undo"])
  })

  it("four fast two-finger taps undo twice", () => {
    const { actions, tap } = setup()
    tap(0)
    tap(400)
    tap(800)
    tap(1000)
    expect(actions).toEqual(["undo", "undo"])
  })

  it("two three-finger taps redo once", () => {
    const { actions, tap } = setup((a) => a !== "undo")
    tap(0, 3)
    tap(400, 3)
    expect(actions).toEqual(["redo"])
  })

  it("six three-finger taps redo three times", () => {
    const { actions, tap } = setup()
    for (let i = 0; i < 6; i++) tap(i * 200, 3)
    expect(actions).toEqual(["redo", "redo", "redo"])
  })

  it("accepts a gap of 440 ms (iPad mini 5) and splits at 460 ms", () => {
    const { actions, tap } = setup()
    tap(0)
    tap(85 + 440)
    tap(85 + 440 + 85 + 440)
    expect(actions).toEqual(["undo"])
    const second = setup()
    second.tap(0)
    second.tap(85 + 460)
    expect(second.actions).toEqual([])
  })

  it("gives nothing for a slow tap, a moving tap, or one finger", () => {
    for (const variant of [{ duration: 400, move: 0, fingers: 2 }, { duration: 80, move: 30, fingers: 2 }, { duration: 80, move: 0, fingers: 1 }, { duration: 80, move: 0, fingers: 4 }]) {
      const { actions, tap } = setup()
      tap(0, variant.fingers, variant.duration, variant.move)
      tap(300, variant.fingers, variant.duration, variant.move)
      expect(actions).toEqual([])
    }
  })

  it("a scroll after a double tap ends the run, so a later tap cannot redo", () => {
    const { actions, taps, tap } = setup()
    tap(0)
    tap(300)
    taps.pointerDown(9, 0, 0, 500)
    taps.pointerMove(9, 0, 200)
    taps.pointerUp(9, 900)
    tap(1000)
    expect(actions).toEqual(["undo"])
  })

  it("a cancelled touch ends the run", () => {
    const { actions, taps, tap } = setup()
    tap(0)
    tap(300)
    taps.pointerDown(9, 0, 0, 500)
    taps.pointerCancel(9)
    tap(600)
    expect(actions).toEqual(["undo"])
  })

  it("a mixed finger count ends the pair and reports each run once", () => {
    const actions: string[] = []
    const runs: unknown[] = []
    const taps = new FingerTaps((action) => { actions.push(action); return true }, (run) => runs.push(run))
    const tap = (time: number, fingers: number): void => {
      for (let i = 0; i < fingers; i++) taps.pointerDown(i, 100 * i, 0, time)
      for (let i = 0; i < fingers; i++) taps.pointerUp(i, time + 50)
    }
    tap(0, 2)
    tap(100, 3)
    tap(200, 3)
    taps.flush()
    taps.flush()
    expect(actions).toEqual(["redo"])
    expect(runs).toEqual([{ fingers: 2, taps: 1, action: "none" }, { fingers: 3, taps: 2, action: "redo" }])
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
