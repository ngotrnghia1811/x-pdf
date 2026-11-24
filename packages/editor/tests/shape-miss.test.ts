import { describe, expect, it } from "vitest"
import { detectShape, explainShape } from "../src/ink/shape-detect"
import { holdMovedText, missFields, nearestMiss, shapeMissText, strokeSize, type ShapeRule } from "../src/ink/shape-miss"

// Strokes that fail one rule each, in screen px (scale 1 unless a test says so). The
// tests check the rule, the number, and that no stroke changes its result (Q-A 2:14.4).

interface P {
  x: number
  y: number
}

// Points along a polyline, `spacing` apart. `bend` adds a smooth sideways wave to each edge.
function walk(poly: P[], spacing = 4, bend = 0): number[] {
  const out: number[] = []
  for (let i = 1; i < poly.length; i++) {
    const a = poly[i - 1] as P
    const b = poly[i] as P
    const length = Math.hypot(b.x - a.x, b.y - a.y)
    const steps = Math.max(1, Math.round(length / spacing))
    const nx = -(b.y - a.y) / length
    const ny = (b.x - a.x) / length
    for (let j = i === 1 ? 0 : 1; j <= steps; j++) {
      const t = j / steps
      const d = bend * Math.sin(Math.PI * t)
      out.push(a.x + (b.x - a.x) * t + nx * d, a.y + (b.y - a.y) * t + ny * d)
    }
  }
  return out
}

function square(size: number, bend = 0, back = 0): number[] {
  const c: P[] = [
    { x: 100, y: 100 },
    { x: 100 + size, y: 100 },
    { x: 100 + size, y: 100 + size },
    { x: 100, y: 100 + size },
    { x: 100, y: 100 + back },
  ]
  return walk(c, 4, bend)
}

function circle(radius: number, turns = 1, squash = 1): number[] {
  const out: number[] = []
  const count = Math.round(60 * turns)
  for (let i = 0; i <= count; i++) {
    const t = (2 * Math.PI * turns * i) / count
    out.push(300 + radius * Math.cos(t), 300 + radius * squash * Math.sin(t))
  }
  return out
}

function rules(points: number[], scale = 1, tool: "pen" | "highlighter" = "pen"): ShapeRule[] {
  return explainShape(points, scale, tool).misses.map((miss) => miss.rule)
}

function nearest(points: number[], scale = 1, tool: "pen" | "highlighter" = "pen") {
  return nearestMiss(explainShape(points, scale, tool).misses)
}

describe("explainShape gives the shape of detectShape", () => {
  it("a good square and a good circle snap and have no miss", () => {
    for (const points of [square(160), circle(80)]) {
      const found = explainShape(points, 1, "pen")
      expect(found.shape).not.toBeNull()
      expect(found.misses).toEqual([])
      expect(found.shape).toEqual(detectShape(points, 1, "pen"))
    }
  })

  it("gives the same answer as detectShape for many strokes", () => {
    const strokes = [square(160), square(160, 12), square(160, 30), square(160, 0, 60), circle(80), circle(80, 2), circle(80, 0.6), circle(80, 1, 0.05), square(20), [1, 2], []]
    for (const points of strokes) {
      for (const scale of [0.5, 1, 1.3, 2]) {
        for (const tool of ["pen", "highlighter"] as const) {
          const found = explainShape(points, scale, tool)
          expect(found.shape).toEqual(detectShape(points, scale, tool))
          // A shape has no miss. A stroke with no shape has at least one miss.
          expect(found.misses.length === 0).toBe(found.shape !== null)
        }
      }
    }
  })
})

describe("explainShape names the rule that refused", () => {
  it("few points", () => {
    expect(nearest([1, 2, 3, 4])?.rule).toBe("few-points")
    expect(nearest([1, 2, 3, 4])).toMatchObject({ value: 2, limit: 3, unit: "pts" })
  })

  it("no scale", () => {
    expect(nearest(square(160), 0)?.rule).toBe("no-scale")
  })

  it("a stroke shorter than the smallest shape", () => {
    const miss = nearest(walk([{ x: 0, y: 0 }, { x: 20, y: 0 }], 2))
    expect(miss).toMatchObject({ rule: "path-short", limit: 40, unit: "px" })
    expect(miss?.value).toBeCloseTo(20, 5)
  })

  it("the same stroke at a larger scale is long enough", () => {
    const points = walk([{ x: 0, y: 0 }, { x: 20, y: 0 }], 2)
    expect(detectShape(points, 1, "pen")).toBeNull()
    expect(detectShape(points, 3, "pen")).not.toBeNull()
  })

  it("a line that bows", () => {
    // 200 px long and 20 px off the chord in the middle: 10 percent, the limit is 6.
    const points = walk([{ x: 0, y: 0 }, { x: 200, y: 0 }], 4, 20)
    expect(rules(points)).toContain("line-bow")
    const miss = explainShape(points, 1, "pen").misses.find((m) => m.rule === "line-bow")
    expect(miss?.unit).toBe("%")
    expect(miss?.value).toBeCloseTo(10, 0)
    expect(miss?.limit).toBeCloseTo(6, 5)
  })

  it("the line limit in px takes over for a long line", () => {
    // 400 px long: 16 px is 4 percent of the chord, so the limit is 4 percent.
    const points = walk([{ x: 0, y: 0 }, { x: 400, y: 0 }], 4, 24)
    const miss = explainShape(points, 1, "pen").misses.find((m) => m.rule === "line-bow")
    expect(miss?.limit).toBeCloseTo(4, 5)
  })

  it("a zigzag that stays near its chord has a long path", () => {
    const zigzag: P[] = [{ x: 0, y: 0 }]
    for (let i = 1; i <= 25; i++) zigzag.push({ x: i * 8, y: i % 2 === 0 || i === 25 ? 0 : 10 })
    const points = walk(zigzag, 2)
    const miss = explainShape(points, 1, "pen").misses.find((m) => m.rule === "line-path")
    expect(miss).toMatchObject({ unit: "x", limit: 1.15 })
    expect(miss?.value).toBeGreaterThan(1.15)
  })

  it("a closed shape with a gap between the end and the start", () => {
    // A square that stops after 70 percent of its path.
    const points = square(160, 0, 0).slice(0, Math.floor(square(160).length * 0.7))
    const miss = nearest(points)
    expect(miss?.rule).toBe("close-gap")
    expect(miss?.unit).toBe("%")
    expect(miss?.limit).toBeCloseTo(20, 5)
  })

  it("a path that goes around too little or too much", () => {
    expect(rules(circle(80, 2))).toContain("turns-high")
    const high = explainShape(circle(80, 2), 1, "pen").misses.find((m) => m.rule === "turns-high")
    expect(high?.value).toBeCloseTo(2, 1)
    expect(high?.limit).toBe(1.4)
    // Out along a line and back: the end is at the start, and it turns around no center.
    const back = walk([{ x: 0, y: 0 }, { x: 160, y: 0 }, { x: 0, y: 0 }], 4)
    expect(rules(back)).toContain("turns-low")
  })

  it("a box with sides that bend too much", () => {
    // Each side bows 30 px out: the error is about 12 percent, the limit is 6.5.
    const points = square(160, 30)
    const found = explainShape(points, 1, "pen")
    expect(found.shape).toBeNull()
    const miss = found.misses.find((m) => m.rule === "box-error")
    expect(miss?.unit).toBe("%")
    expect(miss?.limit).toBeCloseTo(6.5, 5)
    expect(miss?.value).toBeGreaterThan(6.5)
  })

  it("an oval that is too far off", () => {
    const points = square(160, 30)
    const miss = explainShape(points, 1, "pen").misses.find((m) => m.rule === "oval-error")
    expect(miss?.limit).toBeCloseTo(6, 5)
    expect(miss?.value).toBeGreaterThan(6)
  })

  it("a thin box is too small and too flat", () => {
    const thin: P[] = [
      { x: 0, y: 0 },
      { x: 300, y: 0 },
      { x: 300, y: 8 },
      { x: 0, y: 8 },
      { x: 0, y: 0 },
    ]
    const names = rules(walk(thin, 4))
    expect(names).toContain("box-size")
    expect(names).toContain("box-aspect")
  })

  it("a highlighter loop gets line rules only", () => {
    const names = rules(circle(80), 1, "highlighter")
    expect(names.every((name) => name.startsWith("line-"))).toBe(true)
    expect(names.length).toBeGreaterThan(0)
  })
})

describe("the nearest miss and the log line", () => {
  it("picks the rule with the smallest distance to a pass", () => {
    const miss = nearest(square(160, 30))
    // The box and the oval both refuse the stroke. The line refuses it much more.
    expect(["box-error", "oval-error"]).toContain(miss?.rule)
  })

  it("writes the line form that the README names", () => {
    const points = square(160, 30)
    const text = shapeMissText("pen", points, 1, explainShape(points, 1, "pen").misses)
    expect(text).toBe("pen size=160x160 rule=box-error value=11.9% limit=6.5% also=oval-error:14%/6%")
  })

  it("writes the size in screen px", () => {
    expect(strokeSize([0, 0, 100, 50], 2)).toBe("200x100")
    expect(strokeSize([], 1)).toBe("0x0")
    expect(strokeSize([0, 0, 10, 10], 0)).toBe("0x0")
  })

  it("writes a rule with no number as the rule only", () => {
    expect(missFields({ rule: "oval-fit", value: null, limit: null, unit: "", over: Infinity })).toBe("rule=oval-fit")
    expect(missFields({ rule: "turns-low", value: 0.4, limit: 0.85, unit: "turns", over: 2 })).toBe("rule=turns-low value=0.4turns limit=0.85turns")
  })

  it("writes no line when there is no miss", () => {
    expect(shapeMissText("pen", [], 1, [])).toBeNull()
  })

  it("writes the hold moved line with the numbers", () => {
    const text = holdMovedText("pen", square(160), 1, 6.24, 412.6, "box")
    expect(text).toBe("pen size=160x160 rule=hold-moved value=6.2px limit=4px paused=413ms shape=box")
  })
})
