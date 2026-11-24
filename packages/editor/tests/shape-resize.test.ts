import { describe, expect, it } from "vitest"
import { LiveStroke, type LiveStrokeListener } from "../src/ink/live-stroke"
import { detectShape, type DetectedShape, type ShapeFrame } from "../src/ink/shape-detect"
import { MIN_RESIZE_PX, RESIZE_START_PX, ShapeResize, framePoints, resizedFrame } from "../src/ink/shape-resize"

// SCALE is CSS px for each page unit: an iPad mini 5 at fit width (as in shape-detect.test.ts).
const SCALE = 1.3

interface P {
  x: number
  y: number
}

const degrees = (d: number): number => (d * Math.PI) / 180

// A clean closed polyline at a spacing of 4 units, clockwise on the screen, that ends a little past its start.
function trace(corners: P[], spacing = 4): number[] {
  const out: number[] = []
  for (let i = 1; i < corners.length; i++) {
    const a = corners[i - 1] as P
    const b = corners[i] as P
    const steps = Math.max(1, Math.round(Math.hypot(b.x - a.x, b.y - a.y) / spacing))
    for (let j = i === 1 ? 0 : 1; j <= steps; j++) out.push(a.x + ((b.x - a.x) * j) / steps, a.y + ((b.y - a.y) * j) / steps)
  }
  return out
}

function squarePoints(side: number, center: P): number[] {
  const h = side / 2
  const c = [
    { x: center.x - h, y: center.y - h },
    { x: center.x + h, y: center.y - h },
    { x: center.x + h, y: center.y + h },
    { x: center.x - h, y: center.y + h },
    { x: center.x - h, y: center.y - h },
    { x: center.x - h + 0.08 * side, y: center.y - h },
  ]
  return trace(c)
}

function ovalPoints(a: number, b: number, angle: number, center: P): number[] {
  const out: number[] = []
  const n = 120
  for (let i = 0; i <= n * 1.05; i++) {
    const t = (2 * Math.PI * i) / n
    const u = a * Math.cos(t)
    const v = b * Math.sin(t)
    out.push(center.x + u * Math.cos(angle) - v * Math.sin(angle), center.y + u * Math.sin(angle) + v * Math.cos(angle))
  }
  return out
}

function lineEnds(points: number[]): { from: P; to: P } {
  return { from: { x: points[0] as number, y: points[1] as number }, to: { x: points[points.length - 2] as number, y: points[points.length - 1] as number } }
}

function detected(points: number[]): DetectedShape & { frame: ShapeFrame } {
  const shape = detectShape(points, SCALE, "pen")
  if (!shape?.frame) throw new Error("the points make no shape")
  return shape as DetectedShape & { frame: ShapeFrame }
}

// The last point of the stroke is where the pen was at the snap.
function anchorOf(points: number[]): P {
  return { x: points[points.length - 2] as number, y: points[points.length - 1] as number }
}

function size(points: number[]): { width: number; height: number; cx: number; cy: number } {
  const xs = points.filter((_, i) => i % 2 === 0)
  const ys = points.filter((_, i) => i % 2 === 1)
  const minX = Math.min(...xs)
  const maxX = Math.max(...xs)
  const minY = Math.min(...ys)
  const maxY = Math.max(...ys)
  return { width: maxX - minX, height: maxY - minY, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2 }
}

describe("the frame of a detected shape", () => {
  it("makes the same points again, for a line, a box and an oval", () => {
    const shapes = [detected(trace([{ x: 10, y: 10 }, { x: 250, y: 40 }])), detected(squarePoints(120, { x: 200, y: 200 })), detected(ovalPoints(80, 45, degrees(20), { x: 300, y: 300 }))]
    expect(shapes.map((s) => s.kind)).toEqual(["line", "box", "ellipse"])
    for (const shape of shapes) expect(framePoints(shape.frame, true)).toEqual(shape.points)
  })
})

describe("resize of a box", () => {
  const points = squarePoints(120, { x: 200, y: 200 })
  const shape = detected(points)
  const anchor = anchorOf(points)

  it("changes nothing for a move of 4 screen px or less", () => {
    const resize = new ShapeResize(shape.frame, anchor)
    expect(resize.move(anchor.x + RESIZE_START_PX / SCALE, anchor.y, SCALE)).toBeNull()
    expect(resize.move(anchor.x, anchor.y - RESIZE_START_PX / SCALE, SCALE)).toBeNull()
    expect(resize.changed).toBe(false)
    expect(resize.finalPoints()).toBeNull()
  })

  it("starts after more than 4 screen px, and measures the screen and not the page", () => {
    const resize = new ShapeResize(shape.frame, anchor)
    // 4.5 page units are 5.85 px at this scale, but only 4.5 px at scale 1: both are over 4.
    expect(resize.move(anchor.x + 4.5, anchor.y, SCALE)).not.toBeNull()
    const slow = new ShapeResize(shape.frame, anchor)
    // 3 page units at scale 1.3 are 3.9 px: still inside.
    expect(slow.move(anchor.x + 3, anchor.y, SCALE)).toBeNull()
    // The same 3 page units are 6 px at scale 2: outside.
    expect(slow.move(anchor.x + 3, anchor.y, 2)).not.toBeNull()
  })

  it("grows around the center and stays a square", () => {
    const resize = new ShapeResize(shape.frame, anchor)
    const live = resize.move(anchor.x + 30, anchor.y - 30, SCALE) as number[]
    const before = size(shape.points)
    const after = size(live)
    expect(after.width).toBeGreaterThan(before.width)
    expect(after.width).toBeCloseTo(after.height, 6)
    expect(after.cx).toBeCloseTo(before.cx, 6)
    expect(after.cy).toBeCloseTo(before.cy, 6)
  })

  it("shrinks around the center, and the corner under the pen follows it", () => {
    const resize = new ShapeResize(shape.frame, anchor)
    const live = resize.move(200 + (anchor.x - 200) * 0.5, 200 + (anchor.y - 200) * 0.5, SCALE) as number[]
    const after = size(live)
    expect(after.width).toBeCloseTo(60, 6)
    expect(after.height).toBeCloseTo(60, 6)
  })

  it("keeps its angle and the ratio of a turned box", () => {
    const c = { x: 300, y: 300 }
    const turned = [
      { x: -80, y: -40 },
      { x: 80, y: -40 },
      { x: 80, y: 40 },
      { x: -80, y: 40 },
      { x: -80, y: -40 },
      { x: -60, y: -40 },
    ].map((p) => ({ x: c.x + p.x * Math.cos(degrees(25)) - p.y * Math.sin(degrees(25)), y: c.y + p.x * Math.sin(degrees(25)) + p.y * Math.cos(degrees(25)) }))
    const tilted = detected(trace(turned))
    expect(tilted.kind).toBe("box")
    if (tilted.frame.kind !== "box") throw new Error("not a box")
    const start = anchorOf(trace(turned))
    const next = resizedFrame(tilted.frame, start, { x: c.x + (start.x - c.x) * 1.7, y: c.y + (start.y - c.y) * 1.7 }, SCALE)
    if (next.kind !== "box") throw new Error("not a box")
    expect(next.rect.angle).toBe(tilted.frame.rect.angle)
    expect(next.rect.hx / next.rect.hy).toBeCloseTo(tilted.frame.rect.hx / tilted.frame.rect.hy, 9)
    expect(next.rect.hx).toBeCloseTo(tilted.frame.rect.hx * 1.7, 6)
    expect(next.rect.cx).toBe(tilted.frame.rect.cx)
    expect(next.rect.cy).toBe(tilted.frame.rect.cy)
  })

  it("goes back to the first size when the pen comes back to the place of the snap", () => {
    const resize = new ShapeResize(shape.frame, anchor)
    resize.move(anchor.x + 50, anchor.y, SCALE)
    // Inside the dead zone now, but the latch holds: the shape follows the pen.
    const back = resize.move(anchor.x + 1, anchor.y, SCALE) as number[]
    const first = size(shape.points)
    const again = size(back)
    // 1 unit from the place of the snap is about 1 percent of the pen distance to the center.
    expect(Math.abs(again.width - first.width)).toBeLessThan(2)
    const exact = resize.move(anchor.x, anchor.y, SCALE) as number[]
    expect(size(exact).width).toBeCloseTo(first.width, 9)
  })

  it("never goes below the least size, also with the pen on the center or far past it", () => {
    const resize = new ShapeResize(shape.frame, anchor)
    for (const pen of [{ x: 200, y: 200 }, { x: 200.0001, y: 200 }, { x: 5000, y: -5000 }]) {
      const live = resize.move(pen.x, pen.y, SCALE) as number[]
      expect(live.every(Number.isFinite)).toBe(true)
      const s = size(live)
      expect(Math.min(s.width, s.height) * SCALE).toBeGreaterThanOrEqual(MIN_RESIZE_PX - 1e-9)
    }
    const small = size(resize.move(200, 200, SCALE) as number[])
    expect(small.width * SCALE).toBeCloseTo(MIN_RESIZE_PX, 6)
  })

  it("gives the corners to the live shape and the dense points to the saved one", () => {
    const resize = new ShapeResize(shape.frame, anchor)
    const live = resize.move(anchor.x + 90, anchor.y + 90, SCALE) as number[]
    expect(live.length / 2).toBe(5)
    const saved = resize.finalPoints() as number[]
    expect(saved.length / 2).toBeGreaterThan(100)
    // The same square: both have the same bounds, and the dense one is closed.
    expect(size(saved)).toEqual(size(live))
    expect(saved.slice(0, 2)).toEqual(saved.slice(-2))
    let widest = 0
    for (let i = 2; i < saved.length; i += 2) widest = Math.max(widest, Math.hypot((saved[i] as number) - (saved[i - 2] as number), (saved[i + 1] as number) - (saved[i - 1] as number)))
    expect(widest).toBeLessThanOrEqual(2.0001)
  })
})

describe("resize of a circle and an oval", () => {
  it("keeps a circle a circle", () => {
    const points = ovalPoints(60, 60, 0, { x: 300, y: 300 })
    const shape = detected(points)
    if (shape.frame.kind !== "ellipse") throw new Error("not an oval")
    // The fit of a stroke that overlaps its start has its own center, near (300, 300).
    const { cx, cy } = shape.frame.ellipse
    const anchor = anchorOf(points)
    const resize = new ShapeResize(shape.frame, anchor)
    for (const pen of [{ x: 380, y: 300 }, { x: 330, y: 330 }, { x: 301, y: 420 }, { x: 301, y: 301 }]) {
      const live = resize.move(pen.x, pen.y, SCALE) as number[]
      // The points of the circle are not at the exact extremes, so the bounds differ by a hair.
      const s = size(live)
      expect(Math.abs(s.width - s.height)).toBeLessThan(0.1)
      expect(s.cx).toBeCloseTo(cx, 1)
      expect(s.cy).toBeCloseTo(cy, 1)
      const next = resizedFrame(shape.frame, anchor, pen, SCALE)
      if (next.kind !== "ellipse") throw new Error("not an oval")
      expect(next.ellipse.a).toBe(next.ellipse.b)
    }
  })

  it("keeps the ratio and the angle of an oval", () => {
    const points = ovalPoints(100, 50, degrees(30), { x: 300, y: 300 })
    const shape = detected(points)
    if (shape.frame.kind !== "ellipse") throw new Error("not an oval")
    const anchor = anchorOf(points)
    const { cx, cy } = shape.frame.ellipse
    const next = resizedFrame(shape.frame, anchor, { x: cx + (anchor.x - cx) * 0.6, y: cy + (anchor.y - cy) * 0.6 }, SCALE)
    if (next.kind !== "ellipse") throw new Error("not an oval")
    expect(next.ellipse.angle).toBe(shape.frame.ellipse.angle)
    expect(next.ellipse.a / next.ellipse.b).toBeCloseTo(shape.frame.ellipse.a / shape.frame.ellipse.b, 9)
    expect(next.ellipse.a).toBeCloseTo(shape.frame.ellipse.a * 0.6, 6)
  })

  it("draws the new oval with enough points, so a big circle stays round", () => {
    const points = ovalPoints(40, 40, 0, { x: 300, y: 300 })
    const shape = detected(points)
    if (shape.frame.kind !== "ellipse") throw new Error("not an oval")
    const { cx, cy, a } = shape.frame.ellipse
    const anchor = anchorOf(points)
    const resize = new ShapeResize(shape.frame, anchor)
    const live = resize.move(cx + (anchor.x - cx) * 8, cy + (anchor.y - cy) * 8, SCALE) as number[]
    const radius = a * 8
    // Each point lies on the true circle.
    let worst = 0
    for (let i = 0; i < live.length; i += 2) worst = Math.max(worst, Math.abs(Math.hypot((live[i] as number) - cx, (live[i + 1] as number) - cy) - radius))
    expect(worst).toBeLessThan(1e-6)
    // Between two points the line is a chord. Its middle lies this far inside the circle.
    const chords = []
    for (let i = 2; i < live.length; i += 2) chords.push(Math.hypot((live[i] as number) - (live[i - 2] as number), (live[i + 1] as number) - (live[i - 1] as number)))
    const sag = radius - Math.sqrt(radius ** 2 - (Math.max(...chords) / 2) ** 2)
    expect(sag).toBeLessThan(0.3)
  })
})

describe("resize of a line", () => {
  const rough = trace([{ x: 100, y: 200 }, { x: 330, y: 207 }])
  const shape = detected(rough)
  const anchor = anchorOf(rough)
  const ends = lineEnds(shape.points)

  it("keeps the start and moves the other end with the pen", () => {
    const resize = new ShapeResize(shape.frame, anchor)
    const live = resize.move(anchor.x + 40, anchor.y + 90, SCALE) as number[]
    const moved = lineEnds(live)
    expect(moved.from).toEqual(ends.from)
    expect(moved.to.x).toBeCloseTo(ends.to.x + 40, 6)
    expect(moved.to.y).toBeCloseTo(ends.to.y + 90, 6)
    expect(live.length).toBe(4)
  })

  it("does not jump at the first move", () => {
    const resize = new ShapeResize(shape.frame, anchor)
    const live = resize.move(anchor.x + 5, anchor.y, SCALE) as number[]
    const moved = lineEnds(live)
    expect(Math.hypot(moved.to.x - ends.to.x, moved.to.y - ends.to.y)).toBeLessThan(6)
  })

  it("snaps within 3 degrees of flat and of upright, and not at 5 degrees", () => {
    const length = Math.hypot(ends.to.x - ends.from.x, ends.to.y - ends.from.y)
    const at = (angle: number): P => ({ x: ends.from.x + length * Math.cos(degrees(angle)), y: ends.from.y + length * Math.sin(degrees(angle)) })
    const flat = new ShapeResize(shape.frame, ends.to).move(at(2.5).x, at(2.5).y, SCALE) as number[]
    expect(lineEnds(flat).to.y).toBeCloseTo(ends.from.y, 9)
    const tilted = lineEnds(new ShapeResize(shape.frame, ends.to).move(at(5).x, at(5).y, SCALE) as number[])
    expect(tilted.to.y - ends.from.y).toBeCloseTo(length * Math.sin(degrees(5)), 6)
    const upright = lineEnds(new ShapeResize(shape.frame, ends.to).move(at(87.8).x, at(87.8).y, SCALE) as number[])
    expect(upright.to.x).toBeCloseTo(ends.from.x, 9)
    expect(upright.to.y).toBeGreaterThan(ends.from.y)
  })

  it("keeps a least length, also with the pen on the start", () => {
    const resize = new ShapeResize(shape.frame, anchor)
    const live = resize.move(ends.from.x, ends.from.y, SCALE) as number[]
    const moved = lineEnds(live)
    expect(Math.hypot(moved.to.x - moved.from.x, moved.to.y - moved.from.y) * SCALE).toBeCloseTo(MIN_RESIZE_PX, 6)
    expect(live.every(Number.isFinite)).toBe(true)
  })

  it("makes the dense points of the saved line", () => {
    const resize = new ShapeResize(shape.frame, anchor)
    resize.move(anchor.x + 100, anchor.y, SCALE)
    const saved = resize.finalPoints() as number[]
    expect(saved.length / 2).toBeGreaterThan(100)
  })
})

describe("resize with bad input", () => {
  const points = squarePoints(120, { x: 200, y: 200 })
  const shape = detected(points)
  const anchor = anchorOf(points)

  it("ignores a scale of 0 or less and a point that is not a number", () => {
    const resize = new ShapeResize(shape.frame, anchor)
    expect(resize.move(anchor.x + 50, anchor.y, 0)).toBeNull()
    expect(resize.move(anchor.x + 50, anchor.y, -1)).toBeNull()
    expect(resize.move(Number.NaN, anchor.y, SCALE)).toBeNull()
    expect(resize.move(Number.POSITIVE_INFINITY, anchor.y, SCALE)).toBeNull()
    expect(resize.changed).toBe(false)
  })

  it("leaves the shape alone when the pen was on the center at the snap", () => {
    const frame = resizedFrame(shape.frame, { x: 200, y: 200 }, { x: 260, y: 200 }, SCALE)
    expect(frame).toEqual(shape.frame)
  })
})

describe("the live stroke after a resize", () => {
  const info = { id: "s1", page: "page-1", tool: "pen" as const, color: "#000000", width: 3 }

  it("sends each new shape to the listeners and keeps one stroke", () => {
    const live = new LiveStroke()
    const events: string[] = []
    const listener: LiveStrokeListener = {
      start: () => events.push("start"),
      points: (added) => events.push(`points ${added.length}`),
      reset: (pts, shape) => events.push(`reset ${pts.length} ${shape}`),
      end: () => events.push("end"),
      cancel: () => events.push("cancel"),
    }
    live.listen(listener)
    live.start(info)
    live.add([1, 1, 5, 5, 9, 9])
    live.reshape([0, 0, 1, 1])
    expect(events).toEqual(["start", "points 6"])
    live.replace([0, 0, 10, 10], "line")
    live.reshape([0, 0, 20, 20])
    live.reshape([0, 0, 30, 30])
    live.reshape([])
    live.add([40, 40])
    expect(live.points).toEqual([0, 0, 30, 30])
    expect(events).toEqual(["start", "points 6", "reset 4 line", "reset 4 line", "reset 4 line"])
    const result = live.end()
    expect(result).toMatchObject({ shape: "line", points: [0, 0, 30, 30] })
    live.reshape([1, 1, 2, 2])
    expect(live.points).toEqual([])
  })
})
