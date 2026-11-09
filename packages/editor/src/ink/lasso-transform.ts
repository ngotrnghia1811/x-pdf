import { pointBounds } from "./eraser"
import type { FlatPoints } from "./point-codec"
import { strokeCopy, strokePoints, type StrokeItem } from "./stroke-model"

// The move and the resize of the lasso selection. All values are in page
// units of the unrotated page. Pure code.
//
// WHY the box includes the stroke widths: the dashed box then wraps the ink
// as the eye sees it. A resize scales the points and the widths by one
// factor, so the box scales by that factor too, and the opposite corner stays.

export interface Box {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

export interface PageSize {
  width: number
  height: number
}

export type Corner = "nw" | "ne" | "se" | "sw"

export const CORNERS: Corner[] = ["nw", "ne", "se", "sw"]

// The smallest side that a resize leaves (page units). WHY: a box that
// shrinks to a dot cannot be grabbed again.
export const MIN_BOX = 12

// The offset of a copy from its source (Q-A 14.4 line 2 and the brief).
export const COPY_OFFSET = 16

// A transform of the page space: scale about an anchor, then move.
export interface Transform {
  scale: number
  anchorX: number
  anchorY: number
  dx: number
  dy: number
}

export const NO_TRANSFORM: Transform = { scale: 1, anchorX: 0, anchorY: 0, dx: 0, dy: 0 }

export function strokeBounds(stroke: StrokeItem): Box {
  return pointBounds(strokePoints(stroke), stroke.width / 2)
}

export function selectionBounds(strokes: StrokeItem[]): Box | null {
  let box: Box | null = null
  for (const stroke of strokes) {
    const b = strokeBounds(stroke)
    box = box ? { minX: Math.min(box.minX, b.minX), minY: Math.min(box.minY, b.minY), maxX: Math.max(box.maxX, b.maxX), maxY: Math.max(box.maxY, b.maxY) } : b
  }
  return box
}

// The box as the screen shows it: at least `min` wide and `min` high, centered
// on the real box. WHY (Q-A 19.2 line 6): a thin item such as one line has a
// box with no height. Its corner handles then sit on one line and a finger or
// the stylus cannot grab them. The real box still decides the scale of a
// resize, so a line of zero height keeps zero height.
export function padBox(box: Box, min: number): Box {
  const padX = Math.max(0, (min - (box.maxX - box.minX)) / 2)
  const padY = Math.max(0, (min - (box.maxY - box.minY)) / 2)
  return { minX: box.minX - padX, minY: box.minY - padY, maxX: box.maxX + padX, maxY: box.maxY + padY }
}

export function cornerPoint(box: Box, corner: Corner): { x: number; y: number } {
  return { x: corner === "nw" || corner === "sw" ? box.minX : box.maxX, y: corner === "nw" || corner === "ne" ? box.minY : box.maxY }
}

function oppositeOf(corner: Corner): Corner {
  return corner === "nw" ? "se" : corner === "ne" ? "sw" : corner === "se" ? "nw" : "ne"
}

// The nearest corner within `reach`, or null.
export function cornerAt(box: Box, x: number, y: number, reach: number): Corner | null {
  let best: Corner | null = null
  let bestDistance = reach
  for (const corner of CORNERS) {
    const c = cornerPoint(box, corner)
    const d = Math.hypot(c.x - x, c.y - y)
    if (d <= bestDistance) {
      best = corner
      bestDistance = d
    }
  }
  return best
}

// Where the real corner goes when the pointer moves from `start` to `pointer`.
// WHY the distance and not the pointer place: the screen shows the padded box
// (padBox), so the finger holds a corner that lies away from the real corner.
// The real corner follows the finger by the same distance and does not jump.
export function cornerTarget(box: Box, corner: Corner, start: { x: number; y: number }, pointer: { x: number; y: number }): { x: number; y: number } {
  const c = cornerPoint(box, corner)
  return { x: c.x + pointer.x - start.x, y: c.y + pointer.y - start.y }
}

// The move by (dx, dy), cut so that the box stays inside the page. A box that
// is already outside can stay where it is but moves no further out.
export function moveTransform(box: Box, dx: number, dy: number, page: PageSize): Transform {
  const lowX = Math.min(-box.minX, 0)
  const highX = Math.max(page.width - box.maxX, 0)
  const lowY = Math.min(-box.minY, 0)
  const highY = Math.max(page.height - box.maxY, 0)
  return { scale: 1, anchorX: 0, anchorY: 0, dx: Math.min(highX, Math.max(lowX, dx)), dy: Math.min(highY, Math.max(lowY, dy)) }
}

// The resize that drags `corner` to the pointer. The pointer is projected on
// the diagonal, so the proportions stay. The opposite corner stays.
export function resizeTransform(box: Box, corner: Corner, pointer: { x: number; y: number }, page: PageSize): Transform {
  const fixed = cornerPoint(box, oppositeOf(corner))
  const dragged = cornerPoint(box, corner)
  const diagonalX = dragged.x - fixed.x
  const diagonalY = dragged.y - fixed.y
  const lengthSquared = diagonalX * diagonalX + diagonalY * diagonalY
  const width = box.maxX - box.minX
  const height = box.maxY - box.minY
  const longest = Math.max(width, height)
  if (lengthSquared === 0 || longest === 0) return { ...NO_TRANSFORM, anchorX: fixed.x, anchorY: fixed.y }
  let factor = ((pointer.x - fixed.x) * diagonalX + (pointer.y - fixed.y) * diagonalY) / lengthSquared
  // The box stays inside the page. A box that is already outside may stay.
  let most = Infinity
  if (diagonalX !== 0) most = Math.min(most, (diagonalX > 0 ? page.width - fixed.x : fixed.x) / Math.abs(diagonalX))
  if (diagonalY !== 0) most = Math.min(most, (diagonalY > 0 ? page.height - fixed.y : fixed.y) / Math.abs(diagonalY))
  const least = Math.min(1, MIN_BOX / longest)
  factor = Math.min(Math.max(1, most), Math.max(least, factor))
  return { scale: factor, anchorX: fixed.x, anchorY: fixed.y, dx: 0, dy: 0 }
}

// The offset of a copy: 16 units right and down, or left and up when the page
// has no room on that side.
export function copyTransform(box: Box, page: PageSize): Transform {
  const right = moveTransform(box, COPY_OFFSET, 0, page).dx
  const down = moveTransform(box, 0, COPY_OFFSET, page).dy
  const dx = right === 0 ? moveTransform(box, -COPY_OFFSET, 0, page).dx : right
  const dy = down === 0 ? moveTransform(box, 0, -COPY_OFFSET, page).dy : down
  return { scale: 1, anchorX: 0, anchorY: 0, dx, dy }
}

export function transformPoints(points: FlatPoints, t: Transform): FlatPoints {
  const out: number[] = new Array(points.length)
  for (let i = 0; i + 1 < points.length; i += 2) {
    out[i] = t.anchorX + ((points[i] as number) - t.anchorX) * t.scale + t.dx
    out[i + 1] = t.anchorY + ((points[i + 1] as number) - t.anchorY) * t.scale + t.dy
  }
  return out
}

export function transformBox(box: Box, t: Transform): Box {
  const x1 = t.anchorX + (box.minX - t.anchorX) * t.scale + t.dx
  const x2 = t.anchorX + (box.maxX - t.anchorX) * t.scale + t.dx
  const y1 = t.anchorY + (box.minY - t.anchorY) * t.scale + t.dy
  const y2 = t.anchorY + (box.maxY - t.anchorY) * t.scale + t.dy
  return { minX: Math.min(x1, x2), minY: Math.min(y1, y2), maxX: Math.max(x1, x2), maxY: Math.max(y1, y2) }
}

// A new stroke (new id) with the transform applied. The width scales with the
// points, so the ink looks like a zoom of itself.
export function transformStroke(stroke: StrokeItem, t: Transform): StrokeItem {
  return strokeCopy(stroke, { points: transformPoints(strokePoints(stroke), t), width: stroke.width * t.scale })
}

export function isIdentity(t: Transform): boolean {
  return t.scale === 1 && t.dx === 0 && t.dy === 0
}
