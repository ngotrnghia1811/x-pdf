import { pointBounds } from "./eraser"
import type { FlatPoints } from "./point-codec"
import { strokePoints, type StrokeItem } from "./stroke-model"

// The hit test of the lasso. All values are in page units. Pure code.
//
// The loop is a list of points. The last point joins the first one with a
// straight line, so an open loop still has an inside.

// A stroke is selected when more than this share of its path lies inside the
// loop (Q-A 14.4 line 1: "most of its length").
export const SELECT_SHARE = 0.5

// The distance between two test points along a stroke. WHY 2 units: it is
// finer than the width of a thin line, so a narrow cross of the loop edge
// cannot hide.
const SAMPLE_STEP = 2

// WHY a cap: a long stroke would cost 100 000 tests on a loop of 300 points.
// The share needs no more than this many tests for one stroke.
const MAX_SAMPLES = 400

// A loop shorter than this (path length in page units) is a tap, not a loop.
export const MIN_LOOP_LENGTH = 24

// Even-odd rule: a loop that crosses itself leaves its crossing parts out.
export function pointInLoop(loop: FlatPoints, x: number, y: number): boolean {
  let inside = false
  const n = loop.length / 2
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = loop[i * 2] as number
    const yi = loop[i * 2 + 1] as number
    const xj = loop[j * 2] as number
    const yj = loop[j * 2 + 1] as number
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

// The share (0 to 1) of the path of `points` that lies inside the loop.
export function insideShare(points: FlatPoints, loop: FlatPoints): number {
  if (points.length < 2 || loop.length < 6) return 0
  if (points.length === 2) return pointInLoop(loop, points[0] as number, points[1] as number) ? 1 : 0
  let total = 0
  for (let i = 0; i + 3 < points.length; i += 2) total += Math.hypot((points[i + 2] as number) - (points[i] as number), (points[i + 3] as number) - (points[i + 1] as number))
  if (total === 0) return pointInLoop(loop, points[0] as number, points[1] as number) ? 1 : 0
  const step = Math.max(SAMPLE_STEP, total / MAX_SAMPLES)
  let inside = 0
  for (let i = 0; i + 3 < points.length; i += 2) {
    const ax = points[i] as number
    const ay = points[i + 1] as number
    const bx = points[i + 2] as number
    const by = points[i + 3] as number
    const length = Math.hypot(bx - ax, by - ay)
    if (length === 0) continue
    const count = Math.max(1, Math.ceil(length / step))
    let hits = 0
    for (let k = 0; k < count; k++) {
      const t = (k + 0.5) / count
      if (pointInLoop(loop, ax + (bx - ax) * t, ay + (by - ay) * t)) hits++
    }
    inside += (length * hits) / count
  }
  return inside / total
}

// The strokes with more than half of their path inside the loop.
export function selectStrokes(strokes: StrokeItem[], loop: FlatPoints): StrokeItem[] {
  if (loop.length < 6) return []
  const box = pointBounds(loop, 0)
  return strokes.filter((stroke) => {
    const points = strokePoints(stroke)
    const b = pointBounds(points, 0)
    // A quick reject: the stroke and the loop share no area.
    if (b.maxX < box.minX || b.minX > box.maxX || b.maxY < box.minY || b.minY > box.maxY) return false
    return insideShare(points, loop) > SELECT_SHARE
  })
}

// The length of the path of a loop.
export function loopLength(loop: FlatPoints): number {
  let total = 0
  for (let i = 0; i + 3 < loop.length; i += 2) total += Math.hypot((loop[i + 2] as number) - (loop[i] as number), (loop[i + 3] as number) - (loop[i + 1] as number))
  return total
}
