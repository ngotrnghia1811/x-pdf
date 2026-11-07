import { describe, expect, it } from "vitest"
import { detectShape, snapAngle, type DetectedShape } from "../src/ink/shape-detect"

// The input of hold to shape: points of a hand with a smooth wobble, a small
// jitter, and a start and an end that do not meet. All sizes are page units.
// SCALE is CSS px for each page unit: an iPad mini 5 at fit width.
const SCALE = 1.3

function random(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

interface P {
  x: number
  y: number
}

// A smooth wobble of the given size: three waves with random phases.
function wobble(rand: () => number, size: number): (s: number) => number {
  const waves = [0, 1, 2].map((i) => ({ k: (2 * Math.PI) / (70 + 90 * i + 40 * rand()), phase: rand() * 2 * Math.PI, amp: size * (1 - 0.25 * i) * (0.5 + 0.5 * rand()) }))
  return (s) => waves.reduce((sum, w) => sum + w.amp * Math.sin(w.k * s + w.phase), 0)
}

// Points along a polyline at the spacing of a pen (about 4 page units), with a
// wobble across the direction of the path.
function trace(poly: P[], rand: () => number, noise: number, spacing = 4): number[] {
  const wave = wobble(rand, noise)
  const out: number[] = []
  let walked = 0
  for (let i = 1; i < poly.length; i++) {
    const a = poly[i - 1] as P
    const b = poly[i] as P
    const length = Math.hypot(b.x - a.x, b.y - a.y)
    if (length === 0) continue
    const nx = -(b.y - a.y) / length
    const ny = (b.x - a.x) / length
    const steps = Math.max(1, Math.round(length / spacing))
    for (let j = out.length === 0 ? 0 : 1; j <= steps; j++) {
      const t = j / steps
      const d = wave(walked + length * t) + (rand() - 0.5) * 0.4
      out.push(a.x + (b.x - a.x) * t + nx * d, a.y + (b.y - a.y) * t + ny * d)
    }
    walked += length
  }
  return out
}

const turn = (p: P, angle: number, around: P): P => ({
  x: around.x + (p.x - around.x) * Math.cos(angle) - (p.y - around.y) * Math.sin(angle),
  y: around.y + (p.x - around.x) * Math.sin(angle) + (p.y - around.y) * Math.cos(angle),
})

const degrees = (d: number): number => (d * Math.PI) / 180

function line(seed: number, length: number, angle: number, noise = 2): number[] {
  const rand = random(seed)
  const from = { x: 100, y: 200 }
  const to = { x: 100 + length * Math.cos(degrees(angle)), y: 200 + length * Math.sin(degrees(angle)) }
  return trace([from, to], rand, noise)
}

// A box drawn around its edge. `overlap` > 0 goes on past the start, < 0 stops short.
function box(seed: number, width: number, height: number, angle: number, overlap = 0.05, noise = 2): number[] {
  const rand = random(seed)
  const c = { x: 300, y: 300 }
  const corners = [
    { x: c.x - width / 2, y: c.y - height / 2 },
    { x: c.x + width / 2, y: c.y - height / 2 },
    { x: c.x + width / 2, y: c.y + height / 2 },
    { x: c.x - width / 2, y: c.y + height / 2 },
  ].map((p) => turn(p, degrees(angle), c))
  const perimeter = 2 * (width + height)
  const poly: P[] = [corners[0] as P]
  for (let i = 1; i <= 4; i++) poly.push(corners[i % 4] as P)
  const extra = overlap * perimeter
  if (extra >= 0) {
    const first = poly[0] as P
    const second = poly[1] as P
    const len = Math.hypot(second.x - first.x, second.y - first.y)
    const share = Math.min(extra, len) / len
    poly.push({ x: first.x + (second.x - first.x) * share, y: first.y + (second.y - first.y) * share })
  } else {
    // Stop short: cut the last edge.
    const a = poly[poly.length - 2] as P
    const b = poly[poly.length - 1] as P
    const l = Math.hypot(b.x - a.x, b.y - a.y)
    const keep = Math.max(0, l + extra) / l
    poly[poly.length - 1] = { x: a.x + (b.x - a.x) * keep, y: a.y + (b.y - a.y) * keep }
  }
  return trace(poly, rand, noise)
}

// An oval (or a circle with equal axes), drawn from a random start. `turns`
// is the amount of the loop that the pen draws.
function oval(seed: number, a: number, b: number, angle: number, turns = 1.06, noise = 0.03): number[] {
  const rand = random(seed)
  const wave = wobble(rand, 1)
  const start = rand() * 2 * Math.PI
  const out: number[] = []
  const n = 90
  for (let i = 0; i <= n * turns; i++) {
    const t = start + (2 * Math.PI * i) / n
    const k = 1 + noise * wave((i * 2 * Math.PI * Math.max(a, b)) / n / 4) + (rand() - 0.5) * 0.004
    const p = turn({ x: 300 + a * k * Math.cos(t), y: 300 + b * k * Math.sin(t) }, degrees(angle), { x: 300, y: 300 })
    out.push(p.x, p.y)
  }
  return out
}

const kindOf = (shape: DetectedShape | null): string | null => (shape ? shape.kind : null)
const detect = (points: number[], tool: "pen" | "highlighter" = "pen"): DetectedShape | null => detectShape(points, SCALE, tool)

function bounds(points: number[]): { minX: number; maxX: number; minY: number; maxY: number } {
  const xs = points.filter((_, i) => i % 2 === 0)
  const ys = points.filter((_, i) => i % 2 === 1)
  return { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) }
}

const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]

describe("detectShape: what it accepts", () => {
  it("makes a line of a rough line at any angle", () => {
    for (const seed of SEEDS) {
      for (const angle of [0, 17, 45, 90, 123, 200, 300]) {
        const shape = detect(line(seed, 220, angle))
        expect(kindOf(shape), `line seed ${seed} angle ${angle}`).toBe("line")
      }
    }
  })

  it("keeps the middle of the line where the pen drew it", () => {
    const points = line(3, 220, 30, 0)
    const shape = detect(points) as DetectedShape
    const mid = { x: ((points[0] as number) + (points[points.length - 2] as number)) / 2, y: ((points[1] as number) + (points[points.length - 1] as number)) / 2 }
    const out = shape.points
    const shapeMid = { x: ((out[0] as number) + (out[out.length - 2] as number)) / 2, y: ((out[1] as number) + (out[out.length - 1] as number)) / 2 }
    expect(Math.hypot(mid.x - shapeMid.x, mid.y - shapeMid.y)).toBeLessThan(1)
    expect(out.length / 2).toBeGreaterThan(50)
  })

  it("snaps a line within 3 degrees to an axis and not at 5 degrees", () => {
    const flat = detect(line(2, 240, 2.5, 0)) as DetectedShape
    const ys = flat.points.filter((_, i) => i % 2 === 1)
    expect(Math.max(...ys) - Math.min(...ys)).toBeLessThan(1e-9)
    const upright = detect(line(2, 240, 87.5, 0)) as DetectedShape
    const xs = upright.points.filter((_, i) => i % 2 === 0)
    expect(Math.max(...xs) - Math.min(...xs)).toBeLessThan(1e-9)
    const tilted = detect(line(2, 240, 5, 0)) as DetectedShape
    const tys = tilted.points.filter((_, i) => i % 2 === 1)
    expect(Math.max(...tys) - Math.min(...tys)).toBeGreaterThan(15)
    expect(snapAngle(degrees(2.9))).toBe(0)
    expect(snapAngle(degrees(3.1))).toBeCloseTo(degrees(3.1), 9)
    expect(snapAngle(degrees(88))).toBeCloseTo(degrees(90), 9)
  })

  it("makes a box of a rough box, straight and turned", () => {
    for (const seed of SEEDS) {
      for (const [w, h, angle] of [
        [160, 100, 0],
        [120, 120, 3],
        [200, 70, -8],
        [160, 100, 20],
        [140, 90, 35],
        [100, 160, 70],
      ] as const) {
        const shape = detect(box(seed, w, h, angle))
        expect(kindOf(shape), `box seed ${seed} ${w}x${h} at ${angle}`).toBe("box")
      }
    }
  })

  it("makes a box when the pen stops short or goes past the start", () => {
    for (const seed of SEEDS) {
      expect(kindOf(detect(box(seed, 160, 100, 0, 0.12))), `past ${seed}`).toBe("box")
      expect(kindOf(detect(box(seed, 160, 100, 0, -0.08))), `short ${seed}`).toBe("box")
    }
  })

  it("gives a box with exact sides, axis aligned when within 3 degrees", () => {
    const shape = detect(box(4, 160, 100, 2)) as DetectedShape
    const b = bounds(shape.points)
    expect(b.maxX - b.minX).toBeGreaterThan(150)
    expect(b.maxX - b.minX).toBeLessThan(175)
    // Every point sits on the left or right edge, or on the top or bottom edge.
    for (let i = 0; i < shape.points.length; i += 2) {
      const x = shape.points[i] as number
      const y = shape.points[i + 1] as number
      const onVertical = Math.abs(x - b.minX) < 1e-6 || Math.abs(x - b.maxX) < 1e-6
      const onHorizontal = Math.abs(y - b.minY) < 1e-6 || Math.abs(y - b.maxY) < 1e-6
      expect(onVertical || onHorizontal).toBe(true)
    }
    expect(shape.points[0]).toBeCloseTo(shape.points[shape.points.length - 2] as number, 9)
    expect(shape.points[1]).toBeCloseTo(shape.points[shape.points.length - 1] as number, 9)
  })

  it("makes a circle of a rough circle and an oval of a rough oval", () => {
    for (const seed of SEEDS) {
      for (const radius of [40, 60, 90]) expect(kindOf(detect(oval(seed, radius, radius, 0))), `circle ${radius} seed ${seed}`).toBe("ellipse")
      for (const [a, b, angle] of [
        [120, 60, 0],
        [120, 60, 90],
        [110, 50, 30],
        [140, 55, -25],
        [100, 60, 60],
        [90, 36, 0],
      ] as const) {
        const shape = detect(oval(seed, a, b, angle))
        expect(kindOf(shape), `oval ${a}x${b} at ${angle} seed ${seed}`).toBe("ellipse")
      }
    }
  })

  it("makes a true circle when the two axes differ by less than 10 percent", () => {
    const shape = detect(oval(3, 80, 84, 20)) as DetectedShape
    const b = bounds(shape.points)
    expect(Math.abs(b.maxX - b.minX - (b.maxY - b.minY))).toBeLessThan(1)
    const long = detect(oval(3, 120, 60, 0)) as DetectedShape
    const o = bounds(long.points)
    expect(o.maxX - o.minX).toBeGreaterThan(1.7 * (o.maxY - o.minY))
  })

  it("closes the clean oval on its start and spaces the points evenly", () => {
    const shape = detect(oval(5, 80, 50, 0)) as DetectedShape
    expect(shape.points[0]).toBeCloseTo(shape.points[shape.points.length - 2] as number, 6)
    expect(shape.points[1]).toBeCloseTo(shape.points[shape.points.length - 1] as number, 6)
    const gaps: number[] = []
    for (let i = 2; i < shape.points.length; i += 2) gaps.push(Math.hypot((shape.points[i] as number) - (shape.points[i - 2] as number), (shape.points[i + 1] as number) - (shape.points[i - 1] as number)))
    expect(Math.max(...gaps)).toBeLessThan(4)
    expect(shape.points.length / 2).toBeLessThanOrEqual(401)
  })

  it("makes only a straight line with the highlighter", () => {
    for (const seed of SEEDS) {
      expect(kindOf(detect(line(seed, 260, 3, 1.5), "highlighter")), `marker line ${seed}`).toBe("line")
      expect(detect(oval(seed, 70, 70, 0), "highlighter"), `marker circle ${seed}`).toBeNull()
      expect(detect(box(seed, 160, 100, 0), "highlighter"), `marker box ${seed}`).toBeNull()
    }
  })
})

// The control points joined by straight pieces, then traced with a wobble.
function path(controls: [number, number][], seed: number, noise = 0.8): number[] {
  return trace(
    controls.map(([x, y]) => ({ x, y })),
    random(seed),
    noise,
    3,
  )
}

// A smooth curve through the control points (Catmull-Rom), as small steps.
function curve(controls: [number, number][], seed: number, noise = 0.6): number[] {
  const out: P[] = []
  const first = controls[0] as [number, number]
  const last = controls[controls.length - 1] as [number, number]
  const pts = [first, ...controls, last]
  for (let i = 1; i < pts.length - 2; i++) {
    const p0 = pts[i - 1] as [number, number]
    const p1 = pts[i] as [number, number]
    const p2 = pts[i + 1] as [number, number]
    const p3 = pts[i + 2] as [number, number]
    for (let t = 0; t < 1; t += 0.1) {
      const t2 = t * t
      const t3 = t2 * t
      out.push({
        x: 0.5 * (2 * p1[0] + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
        y: 0.5 * (2 * p1[1] + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3),
      })
    }
  }
  out.push({ x: last[0], y: last[1] })
  return trace(out, random(seed), noise, 3)
}

const E_LETTER: [number, number][] = [
  [100, 108],
  [112, 108],
  [118, 100],
  [112, 92],
  [102, 94],
  [97, 104],
  [104, 114],
  [116, 112],
]
const M_LETTER: [number, number][] = [
  [100, 120],
  [101, 100],
  [108, 96],
  [112, 104],
  [112, 120],
  [113, 100],
  [120, 96],
  [124, 104],
  [124, 120],
  [125, 100],
  [132, 96],
  [138, 108],
  [140, 120],
]
const L_LETTER: [number, number][] = [
  [100, 100],
  [104, 80],
  [112, 55],
  [118, 52],
  [116, 62],
  [108, 85],
  [106, 100],
]
const WORD: [number, number][] = [
  [100, 150],
  [102, 110],
  [108, 100],
  [112, 130],
  [118, 120],
  [126, 132],
  [134, 120],
  [140, 140],
  [142, 100],
  [146, 150],
  [152, 120],
  [160, 112],
  [166, 128],
  [172, 136],
  [180, 118],
  [188, 112],
  [196, 126],
  [200, 140],
  [210, 124],
  [220, 118],
  [228, 132],
  [236, 138],
  [248, 120],
]
const big = (controls: [number, number][], factor: number): [number, number][] => controls.map(([x, y]) => [(x - 100) * factor + 100, (y - 100) * factor + 100])

describe("detectShape: what it refuses", () => {
  it("refuses small handwriting letters: o, l, e, m", () => {
    for (const seed of SEEDS) {
      // An "o": a closed loop of 20 by 26 units (26 by 34 px).
      expect(detect(oval(seed, 10, 13, 10, 1.1, 0.04)), `o ${seed}`).toBeNull()
      expect(detect(curve(L_LETTER, seed)), `l ${seed}`).toBeNull()
      expect(detect(curve(E_LETTER, seed)), `e ${seed}`).toBeNull()
      expect(detect(curve(M_LETTER, seed)), `m ${seed}`).toBeNull()
    }
  })

  it("refuses large letters of the same kind and a written word", () => {
    for (const seed of SEEDS) {
      expect(detect(curve(big(E_LETTER, 4), seed)), `big e ${seed}`).toBeNull()
      expect(detect(curve(big(M_LETTER, 4), seed)), `big m ${seed}`).toBeNull()
      expect(detect(curve(big(L_LETTER, 3), seed)), `big l ${seed}`).toBeNull()
      expect(detect(curve(WORD, seed)), `word ${seed}`).toBeNull()
    }
  })

  it("refuses a zigzag, a scribble, a spiral, a half circle and an out-and-back stroke", () => {
    for (const seed of SEEDS) {
      const rand = random(seed + 100)
      // A zigzag along a straight line: near its chord, but a long path.
      const zig: [number, number][] = []
      for (let i = 0; i <= 10; i++) zig.push([100 + i * 24, 200 + (i % 2 === 0 ? -10 : 10)])
      expect(detect(path(zig, seed, 0.3)), `zigzag ${seed}`).toBeNull()
      // A scribble: random corners.
      const scribble: [number, number][] = []
      for (let i = 0; i < 14; i++) scribble.push([100 + rand() * 120, 100 + rand() * 90])
      expect(detect(path(scribble, seed)), `scribble ${seed}`).toBeNull()
      // A spiral of two turns.
      const spiral: number[] = []
      for (let i = 0; i <= 160; i++) {
        const t = (i / 160) * 4 * Math.PI
        const r = 8 + 5.5 * t
        spiral.push(300 + r * Math.cos(t), 300 + r * Math.sin(t))
      }
      expect(detect(spiral), `spiral ${seed}`).toBeNull()
      // A half circle.
      const half: number[] = []
      for (let i = 0; i <= 50; i++) {
        const t = (i / 50) * Math.PI
        half.push(300 + 80 * Math.cos(t), 300 + 80 * Math.sin(t))
      }
      expect(detect(half), `half circle ${seed}`).toBeNull()
      // An out-and-back stroke: it ends where it began.
      const back: [number, number][] = [
        [100, 200],
        [300, 205],
        [100, 200],
      ]
      expect(detect(path(back, seed)), `out and back ${seed}`).toBeNull()
    }
  })

  it("refuses a triangle, a check mark, an L, a U and an S", () => {
    const triangle: [number, number][] = [
      [100, 250],
      [200, 100],
      [300, 250],
      [100, 250],
    ]
    const check: [number, number][] = [
      [100, 200],
      [140, 250],
      [260, 120],
    ]
    const ell: [number, number][] = [
      [100, 100],
      [100, 250],
      [250, 250],
    ]
    const ush: [number, number][] = [
      [100, 100],
      [100, 250],
      [250, 250],
      [250, 100],
    ]
    const ess: [number, number][] = [
      [200, 100],
      [140, 120],
      [200, 170],
      [260, 220],
      [200, 250],
      [140, 240],
    ]
    for (const seed of SEEDS) {
      expect(detect(path(triangle, seed)), `triangle ${seed}`).toBeNull()
      expect(detect(path(check, seed)), `check ${seed}`).toBeNull()
      expect(detect(path(ell, seed)), `L ${seed}`).toBeNull()
      expect(detect(path(ush, seed)), `U ${seed}`).toBeNull()
      expect(detect(curve(ess, seed)), `S ${seed}`).toBeNull()
    }
  })

  it("refuses an arc", () => {
    const arc: number[] = []
    for (let i = 0; i <= 40; i++) {
      const t = degrees(-60 + (i / 40) * 120)
      arc.push(300 + 160 * Math.sin(t), 300 - 160 * Math.cos(t))
    }
    expect(detect(arc)).toBeNull()
  })

  it("refuses a tiny line, a dot and a tiny circle", () => {
    for (const seed of SEEDS) {
      expect(detect(line(seed, 20, 10, 0.3)), `tiny line ${seed}`).toBeNull()
      expect(detect(oval(seed, 8, 8, 0)), `tiny circle ${seed}`).toBeNull()
    }
    expect(detect([100, 100, 100.2, 100.1, 100.1, 100.3])).toBeNull()
    expect(detect([])).toBeNull()
    expect(detect([1, 1, 2, 2])).toBeNull()
    expect(detectShape(line(1, 220, 0), 0, "pen")).toBeNull()
  })

  it("refuses a thin closed loop and a circle drawn twice", () => {
    for (const seed of SEEDS) {
      expect(detect(oval(seed, 120, 4, 0)), `thin loop ${seed}`).toBeNull()
      expect(detect(oval(seed, 70, 70, 0, 2.1)), `double ${seed}`).toBeNull()
    }
  })
})
