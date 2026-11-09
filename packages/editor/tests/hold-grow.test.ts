import { describe, expect, it } from "vitest"
import { GROW_AFTER_MS, GROW_RAMP_MS, GROW_SLOP_PX, HoldGrow } from "../src/ink/hold-grow"
import { detectShape } from "../src/ink/shape-detect"
import { LiveStroke } from "../src/ink/live-stroke"
import { SIZE_RANGES } from "../src/app/sizes"

const MAX = SIZE_RANGES.highlighter.max

function started(base = 12): HoldGrow {
  const grow = new HoldGrow()
  grow.start(100, 100, 0, base, MAX)
  return grow
}

describe("hold to grow", () => {
  it("keeps the slider width for the first 0.6 s", () => {
    const grow = started()
    expect(grow.phase(0)).toBe("waiting")
    expect(grow.widthAt(GROW_AFTER_MS - 1)).toBe(12)
    expect(grow.phase(GROW_AFTER_MS - 1)).toBe("waiting")
  })

  it("grows from the slider width to the maximum in 1 s", () => {
    const grow = started()
    expect(grow.phase(GROW_AFTER_MS)).toBe("growing")
    expect(grow.widthAt(GROW_AFTER_MS)).toBe(12)
    expect(grow.widthAt(GROW_AFTER_MS + GROW_RAMP_MS / 2)).toBeCloseTo((12 + MAX) / 2, 5)
    expect(grow.widthAt(GROW_AFTER_MS + GROW_RAMP_MS)).toBe(MAX)
    expect(grow.atMax(GROW_AFTER_MS + GROW_RAMP_MS)).toBe(true)
    expect(grow.widthAt(GROW_AFTER_MS + GROW_RAMP_MS + 5000)).toBe(MAX)
  })

  it("grows only a little at a time", () => {
    const grow = started()
    let last = grow.widthAt(GROW_AFTER_MS)
    for (let t = GROW_AFTER_MS + 16; t <= GROW_AFTER_MS + GROW_RAMP_MS; t += 16) {
      const width = grow.widthAt(t)
      expect(width).toBeGreaterThanOrEqual(last)
      expect(width - last).toBeLessThan(0.6)
      last = width
    }
  })

  it("stops at the grown width when the pen moves", () => {
    const grow = started()
    grow.move(100 + GROW_SLOP_PX + 1, 100, GROW_AFTER_MS + GROW_RAMP_MS / 2)
    expect(grow.phase(GROW_AFTER_MS + GROW_RAMP_MS / 2)).toBe("ended")
    const frozen = grow.widthAt(GROW_AFTER_MS + GROW_RAMP_MS / 2)
    expect(frozen).toBeCloseTo(12 + (MAX - 12) * 0.5, 5)
    expect(grow.widthAt(GROW_AFTER_MS + 9000)).toBe(frozen)
  })

  it("does not grow when the pen moves before 0.6 s", () => {
    const grow = started()
    grow.move(140, 100, GROW_AFTER_MS - 300)
    expect(grow.phase(5000)).toBe("ended")
    expect(grow.widthAt(5000)).toBe(12)
  })

  it("ignores a small shake of the hand", () => {
    const grow = started()
    for (let t = 0; t < GROW_AFTER_MS; t += 30) grow.move(100 + Math.sin(t) * 2.5, 100 + Math.cos(t) * 2.5, t)
    expect(grow.phase(GROW_AFTER_MS)).toBe("growing")
  })

  it("starts again with the slider width at the next pen down", () => {
    const grow = started(12)
    grow.move(300, 300, GROW_AFTER_MS + GROW_RAMP_MS)
    expect(grow.widthAt(9999)).toBe(MAX)
    grow.stop()
    grow.start(50, 50, 20_000, 12, MAX)
    expect(grow.widthAt(20_000)).toBe(12)
    expect(grow.phase(20_000)).toBe("waiting")
  })

  it("has no phase before the first start and after stop", () => {
    const grow = new HoldGrow()
    expect(grow.phase(0)).toBe("ended")
    const other = started()
    other.stop()
    expect(other.phase(5000)).toBe("ended")
    expect(other.widthAt(5000)).toBe(12)
  })

  it("does not make the slider width larger than the maximum", () => {
    const grow = new HoldGrow()
    grow.start(0, 0, 0, MAX, MAX)
    expect(grow.widthAt(GROW_AFTER_MS + GROW_RAMP_MS)).toBe(MAX)
  })
})

describe("hold to grow and hold to shape", () => {
  // The hold at the start of a stroke has no length. The shape finder returns
  // nothing, so hold to shape (0.5 s) never replaces the stroke that grows.
  it("the shape finder sees no shape in a hold at the start", () => {
    const points: number[] = []
    for (let i = 0; i < 40; i++) points.push(100 + Math.sin(i) * 1.5, 100 + Math.cos(i * 1.7) * 1.5)
    for (const tool of ["highlighter", "pen"] as const) expect(detectShape(points, 1, tool)).toBeNull()
  })

  it("the shape finder sees no shape in a single point", () => {
    expect(detectShape([100, 100], 1, "highlighter")).toBeNull()
  })

  it("a line that follows the hold still becomes a straight line", () => {
    const points: number[] = [100, 100]
    for (let i = 1; i <= 40; i++) points.push(100 + i * 6, 100 + Math.sin(i) * 0.4)
    expect(detectShape(points, 1, "highlighter")?.kind).toBe("line")
  })
})

describe("the live stroke width", () => {
  it("changes the width of the stroke in progress and tells the listeners", () => {
    const live = new LiveStroke()
    const widths: number[] = []
    live.listen({ start: () => undefined, points: () => undefined, reset: () => undefined, end: () => undefined, cancel: () => undefined, width: (w) => widths.push(w) })
    live.start({ id: "a", page: "page-1", tool: "highlighter", color: "#ffe500", width: 12 })
    live.setWidth(20)
    live.setWidth(20)
    expect(live.info?.width).toBe(20)
    expect(widths).toEqual([20])
    expect(live.end()?.info.width).toBe(20)
    live.start({ id: "b", page: "page-1", tool: "highlighter", color: "#ffe500", width: 12 })
    expect(live.info?.width).toBe(12)
  })
})
