import { pointBounds } from "./eraser"
import type { Box } from "./lasso-transform"
import type { FlatPoints } from "./point-codec"
import { strokePoints, type StrokeItem } from "./stroke-model"

// The hit test of the lasso. All values are in page units. Pure code.
//
// The loop is a list of points. The last point joins the first one with a
// straight line, so an open loop still has an inside.
//
// WHY "any part" (Q-A 18.6, Q-A 19.2 line 5): the user wrote "now I need to
// cover whole element to select it". An item is selected when any part of it
// lies inside the loop, or when the loop line crosses it.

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

// The sign of the turn from a-b to a-c.
function turn(ax: number, ay: number, bx: number, by: number, cx: number, cy: number): number {
  return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)
}

// True when c lies in the box of the segment a-b. Use it only when a, b and c
// lie on one line.
function between(ax: number, ay: number, bx: number, by: number, cx: number, cy: number): boolean {
  return cx >= Math.min(ax, bx) && cx <= Math.max(ax, bx) && cy >= Math.min(ay, by) && cy <= Math.max(ay, by)
}

// True when the segment a1-a2 and the segment b1-b2 share a point. A touch counts.
export function segmentsCross(a1x: number, a1y: number, a2x: number, a2y: number, b1x: number, b1y: number, b2x: number, b2y: number): boolean {
  const d1 = turn(b1x, b1y, b2x, b2y, a1x, a1y)
  const d2 = turn(b1x, b1y, b2x, b2y, a2x, a2y)
  const d3 = turn(a1x, a1y, a2x, a2y, b1x, b1y)
  const d4 = turn(a1x, a1y, a2x, a2y, b2x, b2y)
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true
  if (d1 === 0 && between(b1x, b1y, b2x, b2y, a1x, a1y)) return true
  if (d2 === 0 && between(b1x, b1y, b2x, b2y, a2x, a2y)) return true
  if (d3 === 0 && between(a1x, a1y, a2x, a2y, b1x, b1y)) return true
  return d4 === 0 && between(a1x, a1y, a2x, a2y, b2x, b2y)
}

// True when the segment a-b crosses any side of the loop (the closing side too).
export function crossesLoop(loop: FlatPoints, ax: number, ay: number, bx: number, by: number): boolean {
  const n = loop.length / 2
  for (let i = 0, j = n - 1; i < n; j = i++) {
    if (segmentsCross(ax, ay, bx, by, loop[j * 2] as number, loop[j * 2 + 1] as number, loop[i * 2] as number, loop[i * 2 + 1] as number)) return true
  }
  return false
}

function overlaps(a: Box, b: Box): boolean {
  return !(a.maxX < b.minX || a.minX > b.maxX || a.maxY < b.minY || a.minY > b.maxY)
}

// True when any point of the path lies inside the loop, or any segment of the
// path crosses the loop line. A dot counts by its point.
export function pathTouchesLoop(points: FlatPoints, loop: FlatPoints): boolean {
  if (points.length < 2 || loop.length < 6) return false
  const n = points.length
  for (let i = 0; i + 1 < n; i += 2) if (pointInLoop(loop, points[i] as number, points[i + 1] as number)) return true
  const box = pointBounds(loop, 0)
  for (let i = 0; i + 3 < n; i += 2) {
    const ax = points[i] as number
    const ay = points[i + 1] as number
    const bx = points[i + 2] as number
    const by = points[i + 3] as number
    // A quick reject: a segment outside the box of the loop crosses nothing.
    if (Math.max(ax, bx) < box.minX || Math.min(ax, bx) > box.maxX || Math.max(ay, by) < box.minY || Math.min(ay, by) > box.maxY) continue
    if (crossesLoop(loop, ax, ay, bx, by)) return true
  }
  return false
}

// True when any part of the box lies inside the loop, or the loop line crosses
// the box: a corner of the box inside the loop, a point of the loop inside the
// box, or a side of the box that crosses the loop.
export function boxTouchesLoop(box: Box, loop: FlatPoints): boolean {
  if (loop.length < 6) return false
  if (!overlaps(box, pointBounds(loop, 0))) return false
  if (
    pointInLoop(loop, box.minX, box.minY) ||
    pointInLoop(loop, box.maxX, box.minY) ||
    pointInLoop(loop, box.maxX, box.maxY) ||
    pointInLoop(loop, box.minX, box.maxY)
  ) {
    return true
  }
  for (let i = 0; i + 1 < loop.length; i += 2) {
    const x = loop[i] as number
    const y = loop[i + 1] as number
    if (x >= box.minX && x <= box.maxX && y >= box.minY && y <= box.maxY) return true
  }
  return (
    crossesLoop(loop, box.minX, box.minY, box.maxX, box.minY) ||
    crossesLoop(loop, box.maxX, box.minY, box.maxX, box.maxY) ||
    crossesLoop(loop, box.maxX, box.maxY, box.minX, box.maxY) ||
    crossesLoop(loop, box.minX, box.maxY, box.minX, box.minY)
  )
}

// The strokes with any part inside the loop or crossed by the loop line.
export function selectStrokes(strokes: StrokeItem[], loop: FlatPoints): StrokeItem[] {
  if (loop.length < 6) return []
  const box = pointBounds(loop, 0)
  return strokes.filter((stroke) => {
    const points = strokePoints(stroke)
    const b = pointBounds(points, 0)
    // A quick reject: the stroke and the loop share no area.
    if (b.maxX < box.minX || b.minX > box.maxX || b.maxY < box.minY || b.minY > box.maxY) return false
    return pathTouchesLoop(points, loop)
  })
}

// The length of the path of a loop.
export function loopLength(loop: FlatPoints): number {
  let total = 0
  for (let i = 0; i + 3 < loop.length; i += 2) total += Math.hypot((loop[i + 2] as number) - (loop[i] as number), (loop[i + 3] as number) - (loop[i + 1] as number))
  return total
}
