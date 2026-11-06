import type { FlatPoints } from "./point-codec"

// The hit tests of the eraser. All values are in page units.
//
// The eraser moves from one point to the next, so it sweeps a segment with a
// radius. A stroke is hit when its line comes closer to that segment than the
// eraser radius plus half the stroke width.

export interface EraserSweep {
  ax: number
  ay: number
  bx: number
  by: number
  radius: number
}

function pointSegmentDistance(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax
  const dy = by - ay
  const lengthSquared = dx * dx + dy * dy
  let t = lengthSquared === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / lengthSquared
  t = Math.max(0, Math.min(1, t))
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy))
}

function cross(ax: number, ay: number, bx: number, by: number, cx: number, cy: number): number {
  return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)
}

function segmentsCross(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number): boolean {
  const d1 = cross(cx, cy, dx, dy, ax, ay)
  const d2 = cross(cx, cy, dx, dy, bx, by)
  const d3 = cross(ax, ay, bx, by, cx, cy)
  const d4 = cross(ax, ay, bx, by, dx, dy)
  return d1 * d2 < 0 && d3 * d4 < 0
}

function segmentDistance(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number): number {
  if (segmentsCross(ax, ay, bx, by, cx, cy, dx, dy)) return 0
  return Math.min(
    pointSegmentDistance(ax, ay, cx, cy, dx, dy),
    pointSegmentDistance(bx, by, cx, cy, dx, dy),
    pointSegmentDistance(cx, cy, ax, ay, bx, by),
    pointSegmentDistance(dx, dy, ax, ay, bx, by),
  )
}

// True when the sweep touches the stroke.
export function sweepHitsStroke(points: FlatPoints, strokeWidth: number, sweep: EraserSweep): boolean {
  const reach = sweep.radius + strokeWidth / 2
  if (points.length === 2) return pointSegmentDistance(points[0] as number, points[1] as number, sweep.ax, sweep.ay, sweep.bx, sweep.by) <= reach
  for (let i = 0; i + 3 < points.length; i += 2) {
    const d = segmentDistance(points[i] as number, points[i + 1] as number, points[i + 2] as number, points[i + 3] as number, sweep.ax, sweep.ay, sweep.bx, sweep.by)
    if (d <= reach) return true
  }
  return false
}

// The bounds of a point list, grown by a margin.
export function pointBounds(points: FlatPoints, margin: number): { minX: number; minY: number; maxX: number; maxY: number } {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (let i = 0; i + 1 < points.length; i += 2) {
    const x = points[i] as number
    const y = points[i + 1] as number
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (y < minY) minY = y
    if (y > maxY) maxY = y
  }
  return { minX: minX - margin, minY: minY - margin, maxX: maxX + margin, maxY: maxY + margin }
}

// The part erase. It returns null when the sweep does not touch the stroke.
// Otherwise it returns the pieces that stay (an empty list when nothing stays).
//
// WHY the extra points: a long straight segment can have its two ends far from
// the eraser. The segments near the eraser get points at a small spacing
// first, so the cut has the size of the eraser and not of the segment.
export function splitStroke(points: FlatPoints, strokeWidth: number, sweep: EraserSweep): FlatPoints[] | null {
  if (!sweepHitsStroke(points, strokeWidth, sweep)) return null
  const reach = sweep.radius + strokeWidth / 2
  const spacing = Math.max(sweep.radius / 2, 0.25)
  const dense: FlatPoints = []
  for (let i = 0; i + 1 < points.length; i += 2) {
    const x = points[i] as number
    const y = points[i + 1] as number
    if (i > 0) {
      const px = points[i - 2] as number
      const py = points[i - 1] as number
      const near = segmentDistance(px, py, x, y, sweep.ax, sweep.ay, sweep.bx, sweep.by) <= reach + spacing
      const steps = near ? Math.ceil(Math.hypot(x - px, y - py) / spacing) : 1
      for (let s = 1; s < steps; s++) dense.push(px + ((x - px) * s) / steps, py + ((y - py) * s) / steps)
    }
    dense.push(x, y)
  }
  const pieces: FlatPoints[] = []
  let current: FlatPoints = []
  let removed = false
  for (let i = 0; i + 1 < dense.length; i += 2) {
    const x = dense[i] as number
    const y = dense[i + 1] as number
    if (pointSegmentDistance(x, y, sweep.ax, sweep.ay, sweep.bx, sweep.by) <= reach) {
      if (current.length > 0) pieces.push(current)
      current = []
      removed = true
    } else {
      current.push(x, y)
    }
  }
  if (current.length > 0) pieces.push(current)
  if (!removed) return null
  // WHY: a piece of one point shows as a dot that the user did not draw.
  return pieces.filter((piece) => piece.length >= 4)
}
