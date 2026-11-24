import type { FlatPoints } from "./point-codec"
import { maxMiss, minMiss, plainMiss, type ShapeMiss } from "./shape-miss"
import type { InkTool, ShapeKind } from "./stroke-model"

// Hold to shape (unit 2.2): decides if a stroke is a line, a box, or a circle
// or oval, and makes the clean points. Pure code.
//
// WHY it refuses so much: a normal stroke that turns into a shape by mistake
// is worse than a shape that the user must draw again. The 0.5 s hold lowers
// the risk, but this code must still refuse writing and scribbles.
//
// The points are in the coordinates of the unrotated page. A page turns only
// by quarter turns, so "straight", "box" and "oval" mean the same on the
// screen. A snap to the page axes is also a snap to the screen axes.
//
// Every limit that depends on the size of a drawing is in screen px
// (`scale` is the CSS px for each page unit). A person judges a shape by what
// the screen shows.

// A line shorter than this, or a closed shape smaller than this, is never a
// shape. WHY 40: handwriting is about 25 to 35 px high at fit width, so a
// letter such as "o" or "l" stays as written.
export const MIN_SHAPE_PX = 40

// A line: no point is farther from the chord than this share of the chord ...
export const LINE_MAX_DEVIATION = 0.06
// ... and than this many px (a long hand line bows, but not like a curve) ...
export const LINE_MAX_DEVIATION_PX = 16
// ... and the path is not longer than this times the chord. WHY: a zigzag
// stays near its chord, but its path is much longer.
export const LINE_MAX_PATH_RATIO = 1.15

// A closed shape: the end comes back to the start within this share of the
// path length.
export const CLOSE_GAP_RATIO = 0.2
// The path goes around its center this many times. WHY: a spiral turns twice.
// A half circle turns half. A circle drawn with a small overlap turns 1.1.
export const MIN_TURNS = 0.85
export const MAX_TURNS = 1.4

// The error of a fit is the root mean square distance of the points to the
// shape, as a share of a quarter of the path length (the side of a square).
export const BOX_MAX_ERROR = 0.065
export const ELLIPSE_MAX_ERROR = 0.06

// The short side of a box or oval is at least this share of the long side.
export const MIN_ASPECT = 0.1
// A box needs this many sampled points on each of its four sides.
const MIN_POINTS_PER_SIDE = 2

// Two axes that differ by less than this share make a circle.
export const CIRCLE_TOLERANCE = 0.1
// A line, a box or an oval within this angle of an axis turns to the axis.
export const SNAP_DEGREES = 3

// The clean points are this far apart, in page units.
export const SHAPE_SPACING = 2
const MAX_ELLIPSE_POINTS = 400
const SAMPLES = 64

export interface Pt {
  x: number
  y: number
}

// The numbers that made a clean shape. A resize after the snap makes the shape again
// from them at another size (unit 4.12, ink/shape-resize.ts).
// WHY the numbers and not the points: a box or an oval at another size needs its exact
// angle, its center and its start corner. Reading them back from the points gives a
// small angle error (about 0.2 degrees for an oval of 244 points), and the angle must
// stay (Q-A 2:12.4 line 1).
export type ShapeFrame =
  | { kind: "line"; from: Pt; to: Pt }
  | { kind: "box"; rect: Rect; first: Pt; clockwise: boolean }
  | { kind: "ellipse"; ellipse: Ellipse; first: Pt; clockwise: boolean }

export interface DetectedShape {
  kind: ShapeKind
  points: FlatPoints
  // Set by detectShape. A shape that a test or another tool builds can leave it out.
  frame?: ShapeFrame
}

// ---- Small helpers -------------------------------------------------------------

function toPoints(points: FlatPoints): Pt[] {
  const list: Pt[] = []
  for (let i = 0; i + 1 < points.length; i += 2) list.push({ x: points[i] as number, y: points[i + 1] as number })
  return list
}

function pathLength(list: readonly Pt[]): number {
  let length = 0
  for (let i = 1; i < list.length; i++) length += Math.hypot((list[i] as Pt).x - (list[i - 1] as Pt).x, (list[i] as Pt).y - (list[i - 1] as Pt).y)
  return length
}

// `count` points at equal steps along the path. The first and the last point
// stay. WHY: the pen sends points at its own speed, so the raw points crowd
// where the hand was slow. A fit must not weigh those places more.
function resample(list: readonly Pt[], count: number): Pt[] {
  const total = pathLength(list)
  const first = list[0] as Pt
  if (total === 0) return [first]
  const out: Pt[] = [first]
  let segment = 1
  let walked = 0
  for (let i = 1; i < count - 1; i++) {
    const target = (total * i) / (count - 1)
    while (segment < list.length - 1 && walked + Math.hypot((list[segment] as Pt).x - (list[segment - 1] as Pt).x, (list[segment] as Pt).y - (list[segment - 1] as Pt).y) < target) {
      walked += Math.hypot((list[segment] as Pt).x - (list[segment - 1] as Pt).x, (list[segment] as Pt).y - (list[segment - 1] as Pt).y)
      segment += 1
    }
    const a = list[segment - 1] as Pt
    const b = list[segment] as Pt
    const length = Math.hypot(b.x - a.x, b.y - a.y)
    const t = length === 0 ? 0 : (target - walked) / length
    out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })
  }
  out.push(list[list.length - 1] as Pt)
  return out
}

// Turns an angle (radians) to the nearest axis when it is within SNAP_DEGREES.
// An axis is a multiple of 90 degrees.
export function snapAngle(angle: number): number {
  const quarter = Math.PI / 2
  const nearest = Math.round(angle / quarter) * quarter
  return Math.abs(angle - nearest) <= (SNAP_DEGREES * Math.PI) / 180 ? nearest : angle
}

// ---- The line -------------------------------------------------------------------

// `spacing` is the gap of the points in page units. A resize in progress passes Infinity,
// which gives the two ends only (see shape-resize.ts).
export function densePoints(from: Pt, to: Pt, spacing = SHAPE_SPACING): FlatPoints {
  const length = Math.hypot(to.x - from.x, to.y - from.y)
  const steps = Math.max(1, Math.ceil(length / spacing))
  const out: FlatPoints = []
  for (let i = 0; i <= steps; i++) out.push(from.x + ((to.x - from.x) * i) / steps, from.y + ((to.y - from.y) * i) / steps)
  return out
}

// `misses` is null in detectShape and an array in explainShape. A rule that refuses the
// stroke adds its number to the array. It never changes the result (Q-A 2:14.4 line 2).
function fitLine(list: readonly Pt[], minLength: number, scale: number, misses: ShapeMiss[] | null): DetectedShape | null {
  const first = list[0] as Pt
  const last = list[list.length - 1] as Pt
  const chord = Math.hypot(last.x - first.x, last.y - first.y)
  if (chord < minLength) {
    misses?.push(minMiss("line-short", chord * scale, MIN_SHAPE_PX, "px"))
    return null
  }
  const ux = (last.x - first.x) / chord
  const uy = (last.y - first.y) / chord
  let deviation = 0
  for (const p of list) deviation = Math.max(deviation, Math.abs((p.x - first.x) * uy - (p.y - first.y) * ux))
  const maxDeviation = Math.min(LINE_MAX_DEVIATION * chord, LINE_MAX_DEVIATION_PX / scale)
  const path = pathLength(list)
  const ratio = path / chord
  const bowed = deviation > maxDeviation
  // WHY this form: it is the exact test of the first build, so the same strokes snap.
  const long = path > LINE_MAX_PATH_RATIO * chord
  // The numbers are shares of the chord, so that a short line and a long line compare.
  if (bowed) misses?.push(maxMiss("line-bow", (deviation / chord) * 100, (maxDeviation / chord) * 100, "%"))
  if (long) misses?.push(maxMiss("line-path", ratio, LINE_MAX_PATH_RATIO, "x"))
  if (bowed || long) return null
  // The snap turns the line around its middle, so it stays where it was drawn.
  const angle = snapAngle(Math.atan2(last.y - first.y, last.x - first.x))
  const mx = (first.x + last.x) / 2
  const my = (first.y + last.y) / 2
  const half = chord / 2
  const dx = Math.cos(angle) * half
  const dy = Math.sin(angle) * half
  const from = { x: mx - dx, y: my - dy }
  const to = { x: mx + dx, y: my + dy }
  return { kind: "line", points: densePoints(from, to), frame: { kind: "line", from, to } }
}

// ---- Turns around the center ------------------------------------------------------

// The signed number of turns that the path makes around its center. The sign
// follows the screen (y down): clockwise on the screen is positive.
function turnsAround(list: readonly Pt[], center: Pt): number {
  let total = 0
  let previous = Math.atan2((list[0] as Pt).y - center.y, (list[0] as Pt).x - center.x)
  for (let i = 1; i < list.length; i++) {
    const angle = Math.atan2((list[i] as Pt).y - center.y, (list[i] as Pt).x - center.x)
    let delta = angle - previous
    while (delta > Math.PI) delta -= 2 * Math.PI
    while (delta < -Math.PI) delta += 2 * Math.PI
    total += delta
    previous = angle
  }
  return total / (2 * Math.PI)
}

function centroid(list: readonly Pt[]): Pt {
  let x = 0
  let y = 0
  for (const p of list) {
    x += p.x
    y += p.y
  }
  return { x: x / list.length, y: y / list.length }
}

// ---- The box ------------------------------------------------------------------------

export interface Rect {
  cx: number
  cy: number
  hx: number // half width, along the angle
  hy: number
  angle: number
}

// The convex hull in order. The scribble area (scribble-detect.ts) uses it too.
export function convexHull(list: readonly Pt[]): Pt[] {
  const sorted = [...list].sort((a, b) => a.x - b.x || a.y - b.y)
  const cross = (o: Pt, a: Pt, b: Pt): number => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x)
  const lower: Pt[] = []
  for (const p of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2] as Pt, lower[lower.length - 1] as Pt, p) <= 0) lower.pop()
    lower.push(p)
  }
  const upper: Pt[] = []
  for (const p of [...sorted].reverse()) {
    while (upper.length >= 2 && cross(upper[upper.length - 2] as Pt, upper[upper.length - 1] as Pt, p) <= 0) upper.pop()
    upper.push(p)
  }
  lower.pop()
  upper.pop()
  return lower.concat(upper)
}

// The rectangle of the smallest area that holds all the points. Its sides
// run along one edge of the convex hull.
export function minAreaRect(list: readonly Pt[]): Rect | null {
  const hull = convexHull(list)
  if (hull.length < 3) return null
  let best: Rect | null = null
  let bestArea = Infinity
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i] as Pt
    const b = hull[(i + 1) % hull.length] as Pt
    const angle = Math.atan2(b.y - a.y, b.x - a.x)
    const cos = Math.cos(angle)
    const sin = Math.sin(angle)
    let minU = Infinity
    let maxU = -Infinity
    let minV = Infinity
    let maxV = -Infinity
    for (const p of hull) {
      const u = p.x * cos + p.y * sin
      const v = -p.x * sin + p.y * cos
      minU = Math.min(minU, u)
      maxU = Math.max(maxU, u)
      minV = Math.min(minV, v)
      maxV = Math.max(maxV, v)
    }
    const area = (maxU - minU) * (maxV - minV)
    if (area < bestArea) {
      bestArea = area
      const u = (minU + maxU) / 2
      const v = (minV + maxV) / 2
      best = { cx: u * cos - v * sin, cy: u * sin + v * cos, hx: (maxU - minU) / 2, hy: (maxV - minV) / 2, angle }
    }
  }
  return best
}

// The angle of a rectangle or an oval is only defined up to a quarter turn
// (the two axes swap). This keeps the angle in -45 to 45 degrees and swaps
// the half sizes to match.
export function normalizeAxes(hx: number, hy: number, angle: number): { hx: number; hy: number; angle: number } {
  let a = angle
  let x = hx
  let y = hy
  const quarter = Math.PI / 2
  while (a > Math.PI / 4) {
    a -= quarter
    ;[x, y] = [y, x]
  }
  while (a <= -Math.PI / 4) {
    a += quarter
    ;[x, y] = [y, x]
  }
  return { hx: x, hy: y, angle: a }
}

interface Fit {
  error: number
  // The points are on all four sides of the box.
  ok: boolean
  // The number of points on the side with the fewest points.
  fewest: number
}

function boxFit(list: readonly Pt[], rect: Rect, quarter: number): Fit {
  const cos = Math.cos(rect.angle)
  const sin = Math.sin(rect.angle)
  let sum = 0
  const sides = [0, 0, 0, 0]
  for (const p of list) {
    const x = p.x - rect.cx
    const y = p.y - rect.cy
    const u = x * cos + y * sin
    const v = -x * sin + y * cos
    const dx = Math.abs(u) - rect.hx
    const dy = Math.abs(v) - rect.hy
    const d = dx <= 0 && dy <= 0 ? Math.min(-dx, -dy) : Math.hypot(Math.max(dx, 0), Math.max(dy, 0))
    sum += d * d
    // The side that the point is nearest to.
    const side = dx >= dy ? (u >= 0 ? 0 : 1) : v >= 0 ? 2 : 3
    sides[side] = (sides[side] as number) + 1
  }
  return { error: Math.sqrt(sum / list.length) / quarter, ok: sides.every((count) => count >= MIN_POINTS_PER_SIDE), fewest: Math.min(...sides) }
}

export function boxPoints(rect: Rect, first: Pt, clockwise: boolean, spacing = SHAPE_SPACING): FlatPoints {
  const cos = Math.cos(rect.angle)
  const sin = Math.sin(rect.angle)
  const at = (u: number, v: number): Pt => ({ x: rect.cx + u * cos - v * sin, y: rect.cy + u * sin + v * cos })
  // Clockwise on the screen (y down) is the order of increasing angle.
  const corners = [at(-rect.hx, -rect.hy), at(rect.hx, -rect.hy), at(rect.hx, rect.hy), at(-rect.hx, rect.hy)]
  if (!clockwise) corners.reverse()
  // Start at the corner nearest to where the user started.
  let start = 0
  let bestDistance = Infinity
  corners.forEach((corner, index) => {
    const d = Math.hypot(corner.x - first.x, corner.y - first.y)
    if (d < bestDistance) {
      bestDistance = d
      start = index
    }
  })
  const out: FlatPoints = []
  for (let i = 0; i < 4; i++) {
    const a = corners[(start + i) % 4] as Pt
    const b = corners[(start + i + 1) % 4] as Pt
    const edge = densePoints(a, b, spacing)
    // The next edge starts with the end of this one.
    out.push(...(i === 0 ? edge : edge.slice(2)))
  }
  return out
}

// ---- The oval -------------------------------------------------------------------------

export interface Ellipse {
  cx: number
  cy: number
  a: number // half axis along the angle
  b: number
  angle: number
}

// The ellipse from the second moments, then a least squares refit of the two
// axes. WHY the refit: points at equal steps of the path weigh the ends of
// the short axis more than an even spread of the angle does. The moments then
// make a long oval too thin.
function fitEllipse(list: readonly Pt[]): Ellipse | null {
  const c = centroid(list)
  let sxx = 0
  let syy = 0
  let sxy = 0
  for (const p of list) {
    sxx += (p.x - c.x) ** 2
    syy += (p.y - c.y) ** 2
    sxy += (p.x - c.x) * (p.y - c.y)
  }
  const angle = 0.5 * Math.atan2(2 * sxy, sxx - syy)
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  // p u^2 + q v^2 = 1, solved for p and q by least squares.
  let u4 = 0
  let v4 = 0
  let u2v2 = 0
  let u2 = 0
  let v2 = 0
  for (const point of list) {
    const x = point.x - c.x
    const y = point.y - c.y
    const u = x * cos + y * sin
    const v = -x * sin + y * cos
    u4 += u ** 4
    v4 += v ** 4
    u2v2 += u * u * v * v
    u2 += u * u
    v2 += v * v
  }
  const det = u4 * v4 - u2v2 * u2v2
  if (!(Math.abs(det) > 1e-12)) return null
  const p = (u2 * v4 - u2v2 * v2) / det
  const q = (u4 * v2 - u2v2 * u2) / det
  if (!(p > 0) || !(q > 0)) return null
  return { cx: c.x, cy: c.y, a: 1 / Math.sqrt(p), b: 1 / Math.sqrt(q), angle }
}

function ellipseError(list: readonly Pt[], e: Ellipse, quarter: number): number {
  const cos = Math.cos(e.angle)
  const sin = Math.sin(e.angle)
  let sum = 0
  for (const point of list) {
    const x = point.x - e.cx
    const y = point.y - e.cy
    const u = x * cos + y * sin
    const v = -x * sin + y * cos
    const radius = Math.hypot(u, v)
    const rho = Math.hypot(u / e.a, v / e.b)
    // The distance along the ray from the center to the oval.
    const d = rho === 0 ? Math.min(e.a, e.b) : radius * Math.abs(1 - 1 / rho)
    sum += d * d
  }
  return Math.sqrt(sum / list.length) / quarter
}

export function ellipsePoints(e: Ellipse, first: Pt, clockwise: boolean): FlatPoints {
  const cos = Math.cos(e.angle)
  const sin = Math.sin(e.angle)
  const x = first.x - e.cx
  const y = first.y - e.cy
  const start = Math.atan2((-x * sin + y * cos) / e.b, (x * cos + y * sin) / e.a)
  // Ramanujan's approximation of the length of the oval.
  const h = ((e.a - e.b) / (e.a + e.b)) ** 2
  const circumference = Math.PI * (e.a + e.b) * (1 + (3 * h) / (10 + Math.sqrt(4 - 3 * h)))
  const count = Math.min(MAX_ELLIPSE_POINTS, Math.max(24, Math.ceil(circumference / SHAPE_SPACING)))
  const out: FlatPoints = []
  for (let i = 0; i <= count; i++) {
    const t = start + (clockwise ? 1 : -1) * ((2 * Math.PI * i) / count)
    const u = e.a * Math.cos(t)
    const v = e.b * Math.sin(t)
    out.push(e.cx + u * cos - v * sin, e.cy + u * sin + v * cos)
  }
  return out
}

// ---- The decision --------------------------------------------------------------------------

// The clean shape for the points of a stroke, or null when the stroke is not
// a shape. `scale` is the CSS px for each page unit. The highlighter makes
// only a straight line (Q-A 14.4 line 6).
export function detectShape(points: FlatPoints, scale: number, tool: InkTool): DetectedShape | null {
  return decide(points, scale, tool, null)
}

// The same decision, with the reason when the stroke is not a shape (unit 4.12 part C).
// WHY one code path: the shape and the reason must never disagree. `misses` lists every
// rule that refused the stroke, each with its value and its limit (shape-miss.ts).
export function explainShape(points: FlatPoints, scale: number, tool: InkTool): { shape: DetectedShape | null; misses: ShapeMiss[] } {
  const misses: ShapeMiss[] = []
  const shape = decide(points, scale, tool, misses)
  return { shape, misses: shape ? [] : misses }
}

function decide(points: FlatPoints, scale: number, tool: InkTool, misses: ShapeMiss[] | null): DetectedShape | null {
  if (points.length < 6) {
    misses?.push(minMiss("few-points", Math.floor(points.length / 2), 3, "pts"))
    return null
  }
  if (!(scale > 0)) {
    misses?.push(plainMiss("no-scale"))
    return null
  }
  const raw = toPoints(points)
  const minLength = MIN_SHAPE_PX / scale
  const total = pathLength(raw)
  if (total < minLength) {
    misses?.push(minMiss("path-short", total * scale, MIN_SHAPE_PX, "px"))
    return null
  }
  const list = resample(raw, SAMPLES)
  const first = list[0] as Pt
  const last = list[list.length - 1] as Pt
  const line = fitLine(list, minLength, scale, misses)
  if (line) return line
  if (tool === "highlighter") return null

  const length = pathLength(list)
  const gap = Math.hypot(last.x - first.x, last.y - first.y)
  if (gap > CLOSE_GAP_RATIO * length) {
    misses?.push(maxMiss("close-gap", (gap / length) * 100, CLOSE_GAP_RATIO * 100, "%"))
    return null
  }
  const center = centroid(list)
  const signedTurns = turnsAround(list, center)
  const turns = Math.abs(signedTurns)
  if (turns < MIN_TURNS || turns > MAX_TURNS) {
    misses?.push(turns < MIN_TURNS ? minMiss("turns-low", turns, MIN_TURNS, "turns") : maxMiss("turns-high", turns, MAX_TURNS, "turns"))
    return null
  }
  const clockwise = signedTurns > 0
  const quarter = length / 4

  let box: { shape: DetectedShape; error: number } | null = null
  const rect = minAreaRect(list)
  if (!rect) misses?.push(plainMiss("box-degenerate"))
  if (rect) {
    const axes = normalizeAxes(rect.hx, rect.hy, rect.angle)
    const long = Math.max(axes.hx, axes.hy) * 2
    const short = Math.min(axes.hx, axes.hy) * 2
    const fit = boxFit(list, rect, quarter)
    const sized = short >= minLength
    const flat = short >= MIN_ASPECT * long
    if (fit.ok && fit.error <= BOX_MAX_ERROR && sized && flat) {
      const clean: Rect = { cx: rect.cx, cy: rect.cy, hx: axes.hx, hy: axes.hy, angle: snapAngle(axes.angle) }
      box = { shape: { kind: "box", points: boxPoints(clean, first, clockwise), frame: { kind: "box", rect: clean, first, clockwise } }, error: fit.error }
    } else if (misses) {
      if (!fit.ok) misses.push(minMiss("box-sides", fit.fewest, MIN_POINTS_PER_SIDE, "pts"))
      if (!(fit.error <= BOX_MAX_ERROR)) misses.push(maxMiss("box-error", fit.error * 100, BOX_MAX_ERROR * 100, "%"))
      if (!sized) misses.push(minMiss("box-size", short * scale, MIN_SHAPE_PX, "px"))
      if (!flat) misses.push(minMiss("box-aspect", (short / long) * 100, MIN_ASPECT * 100, "%"))
    }
  }
  let oval: { shape: DetectedShape; error: number } | null = null
  const ellipse = fitEllipse(list)
  if (!ellipse) misses?.push(plainMiss("oval-fit"))
  if (ellipse) {
    const axes = normalizeAxes(ellipse.a, ellipse.b, ellipse.angle)
    const long = Math.max(axes.hx, axes.hy) * 2
    const short = Math.min(axes.hx, axes.hy) * 2
    const error = ellipseError(list, ellipse, quarter)
    const sized = short >= minLength
    const flat = short >= MIN_ASPECT * long
    if (error <= ELLIPSE_MAX_ERROR && sized && flat) {
      const round = Math.abs(axes.hx - axes.hy) / Math.max(axes.hx, axes.hy) < CIRCLE_TOLERANCE
      const radius = (axes.hx + axes.hy) / 2
      const clean: Ellipse = round
        ? { cx: ellipse.cx, cy: ellipse.cy, a: radius, b: radius, angle: 0 }
        : { cx: ellipse.cx, cy: ellipse.cy, a: axes.hx, b: axes.hy, angle: snapAngle(axes.angle) }
      oval = { shape: { kind: "ellipse", points: ellipsePoints(clean, first, clockwise), frame: { kind: "ellipse", ellipse: clean, first, clockwise } }, error }
    } else if (misses) {
      if (!(error <= ELLIPSE_MAX_ERROR)) misses.push(maxMiss("oval-error", error * 100, ELLIPSE_MAX_ERROR * 100, "%"))
      if (!sized) misses.push(minMiss("oval-size", short * scale, MIN_SHAPE_PX, "px"))
      if (!flat) misses.push(minMiss("oval-aspect", (short / long) * 100, MIN_ASPECT * 100, "%"))
    }
  }
  if (box && oval) return box.error <= oval.error ? box.shape : oval.shape
  return (box ?? oval)?.shape ?? null
}
