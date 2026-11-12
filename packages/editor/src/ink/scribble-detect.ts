import { convexHull } from "./shape-detect"
import type { FlatPoints } from "./point-codec"

// Scribble to erase (unit 4.6): decides if a finished pen stroke is a scribble,
// one stroke that goes back and forth in a narrow band. It also gives the area
// that the scribble covers. Pure code. It runs once at pen up, never per frame.
//
// WHY it refuses so much: a false erase loses the writing of the user. A missed
// scribble only leaves a zigzag that the user can undo or erase. When in doubt,
// the answer is null.
//
// How it works:
// - The path is cut into passes. A pass is a run in one direction along the
//   main axis of the points (the principal axis).
// - A scribble has at least MIN_REVERSALS reversals. Each inner pass runs over
//   most of the length of the scribble, so the passes lie on top of each other.
// - The band across the passes is narrow.
//
// WHY writing gives null: letters such as m, w, n, u and e move forward along
// the line, so their reversals are small or missing along the main axis. Tall
// letters turn at their ends, but they are as wide as they are high. Cursive
// loops move forward, so each loop is short compared with the whole word.
//
// WHY hatching that moves forward gives null (Q-A 24.3 line 8): one stroke that
// goes up and down while it moves across the paper is shading or a saw tooth.
// Its band is as wide as the area that it covers. Many separate parallel
// strokes are separate strokes, so none of them has a reversal.
//
// Every limit that depends on the size of a drawing is in screen px (`scale` is
// the CSS px for each page unit). The feel is the same at every zoom.

// The scribble is at least this long along its main axis. WHY 36: handwriting
// is about 25 to 35 px high at fit width, so a single letter is never a scribble.
export const MIN_EXTENT_PX = 36

// WHY 3 (Q-A 24.3 line 2): "back and forth at least 3 times". A "W" has 3 turns
// too, but its band is as wide as it is long, so MAX_BAND_RATIO refuses it.
export const MIN_REVERSALS = 3

// A turn counts when the pen goes back by this share of the length. WHY 0.2:
// the jitter of a hand is under 2 px, and the loop of a cursive letter is
// small against a word. A pass of a scribble is much longer than this.
export const TURN_RATIO = 0.2

// Each inner pass is at least this share of the length. WHY 0.5: the passes
// of a scribble cover the same place. This also makes one pass overlap the next
// by at least half. Cursive loops fail here.
export const MIN_PASS_RATIO = 0.5

// The band across the passes is at most this share of the length. WHY 0.45:
// a scribble over a word in the tests has a band 0.2 to 0.36 of its length.
// A box, a circle, a spiral, a letter and a round coil have 0.6 or more.
export const MAX_BAND_RATIO = 0.45

// The path is read as points this far apart. WHY: the pen sends points at its
// own speed. A slow turn must not weigh more than a fast pass.
const SAMPLE_PX = 2
// A long stroke is read with fewer points. WHY: this caps the time at pen up.
const MAX_SAMPLES = 1200
// The shortest list of points that can hold a scribble.
const MIN_POINTS = 8
// The area is the hull of the points grown by half the line width. Each hull
// corner gets this many points around it.
const GROW_STEPS = 8

interface Pt {
  x: number
  y: number
}

export interface DetectedScribble {
  // The closed polygon that the scribble covers, in page units.
  area: FlatPoints
  // The angle of the main axis in radians. 0 is along the page x axis.
  angle: number
  reversals: number
}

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

// Points at equal steps along the path. The first and the last point stay.
function resample(list: readonly Pt[], spacing: number): Pt[] {
  const first = list[0] as Pt
  const out: Pt[] = [first]
  let carry = 0
  let prev = first
  for (let i = 1; i < list.length; i++) {
    const cur = list[i] as Pt
    const seg = Math.hypot(cur.x - prev.x, cur.y - prev.y)
    if (seg === 0) continue
    let s = spacing - carry
    while (s <= seg) {
      out.push({ x: prev.x + ((cur.x - prev.x) * s) / seg, y: prev.y + ((cur.y - prev.y) * s) / seg })
      s += spacing
    }
    carry = seg - (s - spacing)
    prev = cur
  }
  out.push(list[list.length - 1] as Pt)
  return out
}

// The angle of the axis along which the points spread most.
function mainAxis(list: readonly Pt[]): number {
  let mx = 0
  let my = 0
  for (const p of list) {
    mx += p.x
    my += p.y
  }
  mx /= list.length
  my /= list.length
  let sxx = 0
  let syy = 0
  let sxy = 0
  for (const p of list) {
    sxx += (p.x - mx) * (p.x - mx)
    syy += (p.y - my) * (p.y - my)
    sxy += (p.x - mx) * (p.y - my)
  }
  return 0.5 * Math.atan2(2 * sxy, sxx - syy)
}

// The lengths of the passes along the axis. A turn is confirmed when the pen
// goes back by `turn` from its farthest point. The first stop is the start and
// the last stop is the end.
function passLengths(along: readonly number[], turn: number): number[] {
  const first = along[0] as number
  const stops: number[] = [first]
  let direction = 0
  let extreme = first
  for (let i = 1; i < along.length; i++) {
    const v = along[i] as number
    if (direction === 0) {
      if (v - first >= turn) {
        direction = 1
        extreme = v
      } else if (first - v >= turn) {
        direction = -1
        extreme = v
      }
    } else if (direction === 1) {
      if (v > extreme) extreme = v
      else if (extreme - v >= turn) {
        stops.push(extreme)
        direction = -1
        extreme = v
      }
    } else if (v < extreme) extreme = v
    else if (v - extreme >= turn) {
      stops.push(extreme)
      direction = 1
      extreme = v
    }
  }
  if (direction === 0) return []
  stops.push(along[along.length - 1] as number)
  const lengths: number[] = []
  for (let i = 1; i < stops.length; i++) lengths.push(Math.abs((stops[i] as number) - (stops[i - 1] as number)))
  return lengths
}

// The hull of the points grown by `margin` on every side.
function growHull(list: readonly Pt[], margin: number): FlatPoints {
  const hull = convexHull(list)
  const grown: Pt[] = []
  for (const p of hull) {
    for (let k = 0; k < GROW_STEPS; k++) {
      const a = (2 * Math.PI * k) / GROW_STEPS
      grown.push({ x: p.x + margin * Math.cos(a), y: p.y + margin * Math.sin(a) })
    }
  }
  const out: FlatPoints = []
  for (const p of convexHull(grown)) out.push(p.x, p.y)
  return out
}

// `points` are in page units, `scale` is the CSS px for each page unit, `width`
// is the line width in page units. It returns null when the stroke is not a scribble.
export function detectScribble(points: FlatPoints, scale: number, width: number): DetectedScribble | null {
  if (points.length < MIN_POINTS * 2 || !(scale > 0)) return null
  const raw = toPoints(points)
  const screen = raw.map((p) => ({ x: p.x * scale, y: p.y * scale }))
  const total = pathLength(screen)
  // A quick refusal. The shortest scribble has two end passes of 0.2 and two
  // inner passes of 0.5 of its length, so its path is at least 1.4 times that.
  if (total < 1.4 * MIN_EXTENT_PX) return null
  const list = resample(screen, Math.max(SAMPLE_PX, total / MAX_SAMPLES))
  const angle = mainAxis(list)
  const ux = Math.cos(angle)
  const uy = Math.sin(angle)
  const along = list.map((p) => p.x * ux + p.y * uy)
  const across = list.map((p) => -p.x * uy + p.y * ux)
  const extent = Math.max(...along) - Math.min(...along)
  const band = Math.max(...across) - Math.min(...across)
  if (extent < MIN_EXTENT_PX || band > MAX_BAND_RATIO * extent) return null
  const passes = passLengths(along, TURN_RATIO * extent)
  if (passes.length < MIN_REVERSALS + 1) return null
  for (let i = 1; i < passes.length - 1; i++) if ((passes[i] as number) < MIN_PASS_RATIO * extent) return null
  return { area: growHull(raw, width / 2), angle, reversals: passes.length - 1 }
}
