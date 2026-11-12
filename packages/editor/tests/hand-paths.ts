// Hand-like paths for the tests of scribble to erase: a hand that goes back and
// forth, letters, and the shapes that a scribble must not be confused with.
// All paths have a small jitter. A path is a flat list of page units.
//
// SCALE is CSS px for each page unit. 1.3 is an iPad mini 5 at fit width. 3.9
// is the same page at 3 times zoom. A scribble keeps its size on the screen, so
// it has fewer page units at the higher zoom.
export const SCALE = 1.3
export const ZOOMED = 3.9
export const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]

export function random(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export interface P {
  x: number
  y: number
}

export const degrees = (d: number): number => (d * Math.PI) / 180

// A smooth wobble across the direction of the path: three waves with random phases.
function wobble(rand: () => number, size: number): (s: number) => number {
  const waves = [0, 1, 2].map((i) => ({ k: (2 * Math.PI) / (70 + 90 * i + 40 * rand()), phase: rand() * 2 * Math.PI, amp: size * (1 - 0.25 * i) * (0.5 + 0.5 * rand()) }))
  return (s) => waves.reduce((sum, w) => sum + w.amp * Math.sin(w.k * s + w.phase), 0)
}

// Points along a polyline, `spacing` apart, with a wobble and a jitter. The
// unit of the polyline, the spacing and the noise is the same.
export function trace(poly: P[], rand: () => number, noise: number, spacing: number): P[] {
  const wave = wobble(rand, noise)
  const out: P[] = []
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
      const d = wave(walked + length * t) + (rand() - 0.5) * noise * 0.4
      out.push({ x: a.x + (b.x - a.x) * t + nx * d, y: a.y + (b.y - a.y) * t + ny * d })
    }
    walked += length
  }
  return out
}

// Screen px to page units at the given zoom, turned by `angle` degrees and
// placed at (`at.x`, `at.y`) px.
export function toPage(list: P[], scale: number, angle = 0, at: P = { x: 200, y: 300 }): number[] {
  const out: number[] = []
  const c = Math.cos(degrees(angle))
  const s = Math.sin(degrees(angle))
  for (const p of list) out.push((at.x + p.x * c - p.y * s) / scale, (at.y + p.x * s + p.y * c) / scale)
  return out
}

export interface ScribbleOptions {
  // The number of passes. A pass is one run in one direction.
  passes: number
  // The length of the scribble in screen px.
  extent: number
  // The width of the band across the passes in screen px.
  band: number
  angle?: number
  scale?: number
  at?: P
  // Turns with a loop at each end, like a hand that scribbles fast.
  round?: boolean
}

// A scribble: passes between two ends, each pass 60 to 100 percent of the
// length, the band filled from one side to the other.
export function scribble(seed: number, o: ScribbleOptions): number[] {
  const rand = random(seed)
  const scale = o.scale ?? SCALE
  const poly: P[] = []
  let atFar = rand() < 0.5
  let u = atFar ? o.extent * (1 - 0.2 * rand()) : o.extent * 0.2 * rand()
  poly.push({ x: u, y: (rand() - 0.5) * o.band * 0.15 })
  for (let k = 1; k <= o.passes; k++) {
    atFar = !atFar
    u = atFar ? o.extent * (1 - 0.2 * rand()) : o.extent * 0.2 * rand()
    const v = (o.band * k) / o.passes + (rand() - 0.5) * o.band * 0.15
    const prev = poly[poly.length - 1] as P
    if (o.round && k < o.passes) {
      // A loop past the end: the pen overshoots and comes back on the other side.
      const over = (atFar ? 1 : -1) * 0.04 * o.extent
      poly.push({ x: u + over, y: (prev.y + v) / 2 })
    }
    poly.push({ x: u, y: v })
  }
  return toPage(trace(poly, rand, 1.2, 4), scale, o.angle ?? 0, o.at)
}

// A flat coil: the pen draws narrow ovals on the same place.
export function coil(seed: number, extent: number, band: number, turns: number, angle = 0, scale = SCALE): number[] {
  const rand = random(seed)
  const out: P[] = []
  const wave = wobble(rand, 1)
  const n = 40
  for (let i = 0; i <= n * turns; i++) {
    const t = (2 * Math.PI * i) / n
    out.push({ x: (extent / 2) * (1 - Math.cos(t)) * (0.9 + 0.1 * rand()), y: (band / 2) * Math.sin(t) + ((band * i) / (n * turns)) * 0.3 + wave(i * 4) })
  }
  return toPage(out, scale, angle)
}

// A smooth curve through the control points (Catmull-Rom), as small steps. The
// controls are page units at SCALE.
export function curve(controls: [number, number][], seed: number, noise = 0.6): number[] {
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
  return flat(trace(out, random(seed), noise, 3))
}

// Letters in page units, at the size of a pen at fit width.
export const M_LETTER: [number, number][] = [
  [100, 120], [101, 100], [108, 96], [112, 104], [112, 120], [113, 100], [120, 96], [124, 104], [124, 120], [125, 100], [132, 96], [138, 108], [140, 120],
]
export const W_LETTER: [number, number][] = [[100, 96], [105, 120], [111, 100], [117, 120], [124, 96]]
export const N_LETTER: [number, number][] = [[100, 96], [100, 120], [100, 102], [108, 95], [114, 100], [115, 120]]
export const U_LETTER: [number, number][] = [[100, 96], [101, 112], [108, 120], [116, 112], [118, 96], [118, 120]]
export const E_LETTER: [number, number][] = [[100, 108], [112, 108], [118, 100], [112, 92], [102, 94], [97, 104], [104, 114], [116, 112]]
export const L_LETTER: [number, number][] = [[100, 100], [104, 80], [112, 55], [118, 52], [116, 62], [108, 85], [106, 100]]
// A capital M, N and Z as one stroke, as tall as they are wide.
export const CAPITAL_M: [number, number][] = [[100, 140], [100, 100], [114, 125], [128, 100], [128, 140]]
export const CAPITAL_N: [number, number][] = [[100, 140], [100, 100], [124, 140], [124, 100]]
export const CAPITAL_Z: [number, number][] = [[100, 100], [130, 100], [100, 140], [130, 140]]
// A cursive word in one stroke.
export const WORD: [number, number][] = [
  [100, 150], [102, 110], [108, 100], [112, 130], [118, 120], [126, 132], [134, 120], [140, 140], [142, 100], [146, 150], [152, 120], [160, 112],
  [166, 128], [172, 136], [180, 118], [188, 112], [196, 126], [200, 140], [210, 124], [220, 118], [228, 132], [236, 138], [248, 120],
]
export const big = (controls: [number, number][], factor: number): [number, number][] => controls.map(([x, y]) => [(x - 100) * factor + 100, (y - 100) * factor + 100])

// A cursive row of loops that moves forward, like "eeee" or "llll".
export function loops(seed: number, count: number, radius: number, step: number, tall = 1): number[] {
  const rand = random(seed)
  const out: P[] = []
  const n = 24
  for (let i = 0; i <= n * count; i++) {
    const t = (2 * Math.PI * i) / n
    out.push({ x: 100 + (step * t) / (2 * Math.PI) - radius * Math.sin(t), y: 100 - radius * tall * Math.cos(t) })
  }
  return flat(trace(out, rand, 0.5, 3))
}

export function oval(seed: number, a: number, b: number, turns: number): number[] {
  const rand = random(seed)
  const out: number[] = []
  const start = rand() * 2 * Math.PI
  for (let i = 0; i <= 90 * turns; i++) {
    const t = start + (2 * Math.PI * i) / 90
    out.push(300 + a * Math.cos(t), 300 + b * Math.sin(t))
  }
  return out
}

export function spiral(seed: number, turns: number, from: number, to: number): number[] {
  const rand = random(seed)
  const out: number[] = []
  const start = rand() * 2 * Math.PI
  const n = 90 * turns
  for (let i = 0; i <= n; i++) {
    const t = start + (2 * Math.PI * i) / 90
    const r = from + ((to - from) * i) / n
    out.push(300 + r * Math.cos(t), 300 + r * Math.sin(t))
  }
  return out
}

export const flat = (list: P[]): number[] => list.flatMap((p) => [p.x, p.y])

// A path with sharp corners, in page units.
export const polyline = (corners: [number, number][], seed: number, noise = 1.2): number[] =>
  flat(
    trace(
      corners.map(([x, y]) => ({ x, y })),
      random(seed),
      noise,
      3,
    ),
  )
