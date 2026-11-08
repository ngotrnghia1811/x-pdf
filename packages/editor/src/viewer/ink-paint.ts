import { HIGHLIGHTER_ALPHA } from "../app/presets"
import type { FlatPoints } from "../ink/point-codec"
import { savedOutline, strokeOutline } from "../ink/stroke-outline"
import type { ShapeKind, StrokeItem } from "../ink/stroke-model"
import type { Matrix } from "../pages/rotation"

// Draws strokes on a canvas.

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0]

// The curve code is the one in the README of perfect-freehand.
export function outlinePath(outline: number[][]): Path2D {
  const path = new Path2D()
  const first = outline[0]
  if (!first) return path
  path.moveTo(first[0] as number, first[1] as number)
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i] as number[]
    const b = outline[(i + 1) % outline.length] as number[]
    path.quadraticCurveTo(a[0] as number, a[1] as number, ((a[0] as number) + (b[0] as number)) / 2, ((a[1] as number) + (b[1] as number)) / 2)
  }
  path.closePath()
  return path
}

// WHY a cache: a page draws all its strokes again after each change. The
// outline of a saved stroke never changes, so each one is made once.
const pathCache = new WeakMap<StrokeItem, Path2D>()

function strokePath(stroke: StrokeItem): Path2D {
  let path = pathCache.get(stroke)
  if (!path) {
    path = outlinePath(savedOutline(stroke))
    pathCache.set(stroke, path)
  }
  return path
}

// WHY two layers (Q-A 15.4): a highlight is a background. The text under it
// stays black, also when two highlights overlap. The highlight layer is a
// canvas that the page multiplies onto the PDF (CSS mix-blend-mode multiply).
// The pen layer lies above it and stays normal.
//
// WHY the matrix: the strokes sit in the coordinates of the unrotated page
// (Q-A 10.2). The matrix of pages/rotation.ts turns them to the page as shown.
// The canvas has `pixelsPerUnit` device pixels for each page unit.
function prepare(canvas: HTMLCanvasElement, pixelsPerUnit: number, matrix: Matrix): CanvasRenderingContext2D | null {
  const ctx = canvas.getContext("2d")
  if (!ctx) return null
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  const [a, b, c, d, e, f] = matrix
  ctx.setTransform(a * pixelsPerUnit, b * pixelsPerUnit, c * pixelsPerUnit, d * pixelsPerUnit, e * pixelsPerUnit, f * pixelsPerUnit)
  return ctx
}

export function hasHighlighter(strokes: readonly StrokeItem[]): boolean {
  return strokes.some((stroke) => stroke.tool === "highlighter")
}

// Draws the highlighter strokes of a page on a canvas that the page multiplies.
export function paintHighlights(canvas: HTMLCanvasElement, strokes: readonly StrokeItem[], pixelsPerUnit: number, matrix: Matrix = IDENTITY): void {
  const ctx = prepare(canvas, pixelsPerUnit, matrix)
  if (!ctx) return
  ctx.globalAlpha = HIGHLIGHTER_ALPHA
  for (const stroke of strokes) {
    if (stroke.tool !== "highlighter") continue
    ctx.fillStyle = stroke.color
    ctx.fill(strokePath(stroke))
  }
  ctx.globalAlpha = 1
}

// Draws the pen strokes of a page.
export function paintPens(canvas: HTMLCanvasElement, strokes: readonly StrokeItem[], pixelsPerUnit: number, matrix: Matrix = IDENTITY): void {
  const ctx = prepare(canvas, pixelsPerUnit, matrix)
  if (!ctx) return
  for (const stroke of strokes) {
    if (stroke.tool !== "pen") continue
    ctx.fillStyle = stroke.color
    ctx.fill(strokePath(stroke))
  }
}

// Draws all the strokes on a canvas that already holds the page, for a picture.
// The highlighter multiplies onto the page like it does on the screen.
export function paintOnPage(canvas: HTMLCanvasElement, strokes: readonly StrokeItem[], pixelsPerUnit: number, matrix: Matrix = IDENTITY): void {
  const ctx = canvas.getContext("2d")
  if (!ctx) return
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  const [a, b, c, d, e, f] = matrix
  ctx.setTransform(a * pixelsPerUnit, b * pixelsPerUnit, c * pixelsPerUnit, d * pixelsPerUnit, e * pixelsPerUnit, f * pixelsPerUnit)
  ctx.globalCompositeOperation = "multiply"
  ctx.globalAlpha = HIGHLIGHTER_ALPHA
  for (const stroke of strokes) {
    if (stroke.tool !== "highlighter") continue
    ctx.fillStyle = stroke.color
    ctx.fill(strokePath(stroke))
  }
  ctx.globalCompositeOperation = "source-over"
  ctx.globalAlpha = 1
  for (const stroke of strokes) {
    if (stroke.tool !== "pen") continue
    ctx.fillStyle = stroke.color
    ctx.fill(strokePath(stroke))
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0)
}

// Draws one saved stroke with its cached outline. The lasso uses it for the
// strokes that it moves. WHY the cached outline: a move or a resize of the
// whole canvas transform draws the same outline at another place or size, so
// a drag costs one fill for each stroke and builds no new outline.
export function paintSaved(ctx: CanvasRenderingContext2D, stroke: StrokeItem): void {
  ctx.globalAlpha = stroke.tool === "highlighter" ? HIGHLIGHTER_ALPHA : 1
  ctx.fillStyle = stroke.color
  ctx.fill(strokePath(stroke))
  ctx.globalAlpha = 1
}

// Draws the stroke in progress. The transform maps page units to the pixels
// of the live canvas.
export function paintLive(ctx: CanvasRenderingContext2D, points: FlatPoints, width: number, color: string, highlighter: boolean, shape?: ShapeKind): void {
  if (points.length < 2) return
  ctx.globalAlpha = highlighter ? HIGHLIGHTER_ALPHA : 1
  ctx.fillStyle = color
  ctx.fill(outlinePath(strokeOutline(points, width, shape !== undefined, shape)))
  ctx.globalAlpha = 1
}
