import { HIGHLIGHTER_ALPHA } from "../app/presets"
import type { PageInk } from "../ink/page-items"
import type { FlatPoints } from "../ink/point-codec"
import { lineCommands, linePiece, type LineCommand } from "../ink/stroke-line"
import { strokePoints, strokeShape, type ShapeKind, type StrokeItem } from "../ink/stroke-model"
import type { Matrix } from "../pages/rotation"
import { paintNoteGlyphs, paintTextBoxes, paintTextHighlights } from "./item-paint"

// Draws strokes on a canvas.

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0]

function linePath(commands: LineCommand[]): Path2D {
  const path = new Path2D()
  for (const command of commands) {
    if (command.op === "M") path.moveTo(command.x, command.y)
    else if (command.op === "L") path.lineTo(command.x, command.y)
    else if (command.op === "Q") path.quadraticCurveTo(command.cx, command.cy, command.x, command.y)
  }
  return path
}

// WHY a cache: a page draws all its strokes again after each change. The
// center line of a saved stroke never changes, so each path is made once.
const pathCache = new WeakMap<StrokeItem, Path2D>()

function strokePath(stroke: StrokeItem): Path2D {
  let path = pathCache.get(stroke)
  if (!path) {
    path = linePath(lineCommands(strokePoints(stroke), strokeShape(stroke)))
    pathCache.set(stroke, path)
  }
  return path
}

function drawDot(ctx: CanvasRenderingContext2D, points: FlatPoints, width: number): void {
  ctx.beginPath()
  ctx.arc(points[0] as number, points[1] as number, width / 2, 0, Math.PI * 2)
  ctx.fill()
}

// WHY separate opaque pieces for the live pen: each frame adds only its new
// pieces. The pieces have the same geometry as the one path below.
// WHY one path for a saved stroke: separate pieces leave thin seams at their
// joints, from the edge smoothing of each piece. The seams show at 4x zoom.
// A translucent highlighter uses one stroke call, so it never darkens itself.
export function paintLine(ctx: CanvasRenderingContext2D, points: FlatPoints, width: number, color: string, highlighter: boolean, shape?: ShapeKind, from = 0, cached?: Path2D, alpha = HIGHLIGHTER_ALPHA): void {
  if (points.length < 2) return
  ctx.lineWidth = width
  ctx.lineCap = "round"
  ctx.lineJoin = "round"
  ctx.strokeStyle = color
  ctx.fillStyle = color
  // WHY the alpha argument: a diagram highlighter has its own opacity (unit 4.9).
  ctx.globalAlpha = highlighter ? alpha : 1
  if (points.length === 2) drawDot(ctx, points, width)
  else if (highlighter || shape || cached) ctx.stroke(cached ?? linePath(lineCommands(points, shape)))
  else {
    if (from === 0) drawDot(ctx, points, width)
    for (let i = Math.max(2, from); i + 1 < points.length; i += 2) {
      const piece = linePiece(points, i)
      if (!piece) continue
      ctx.stroke(linePath([{ op: "M", x: points[i - 2] as number, y: points[i - 1] as number }, piece]))
    }
  }
  ctx.globalAlpha = 1
}

function drawSaved(ctx: CanvasRenderingContext2D, stroke: StrokeItem): void {
  paintLine(ctx, strokePoints(stroke), stroke.width, stroke.color, stroke.tool === "highlighter", strokeShape(stroke), 0, strokePath(stroke))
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

// True when the page has a highlighter stroke or a text highlight, so it
// needs the highlight canvas.
export function hasHighlighter(content: PageInk): boolean {
  return content.strokes.some((stroke) => stroke.tool === "highlighter") || content.items.some((item) => item.kind === "hl")
}

// Draws the highlights of a page (highlighter strokes and text highlights) on
// a canvas that the page multiplies.
export function paintHighlights(canvas: HTMLCanvasElement, content: PageInk, pixelsPerUnit: number, matrix: Matrix = IDENTITY): void {
  const ctx = prepare(canvas, pixelsPerUnit, matrix)
  if (!ctx) return
  ctx.globalCompositeOperation = "multiply"
  ctx.globalAlpha = HIGHLIGHTER_ALPHA
  for (const stroke of content.strokes) {
    if (stroke.tool !== "highlighter") continue
    drawSaved(ctx, stroke)
  }
  ctx.globalAlpha = 1
  paintTextHighlights(ctx, content.items)
  ctx.globalCompositeOperation = "source-over"
}

// Draws the pen strokes and the text boxes of a page. A picture also gets a
// small note for each comment.
export function paintPens(canvas: HTMLCanvasElement, content: PageInk, pixelsPerUnit: number, matrix: Matrix = IDENTITY, notes = false): void {
  const ctx = prepare(canvas, pixelsPerUnit, matrix)
  if (!ctx) return
  for (const stroke of content.strokes) {
    if (stroke.tool !== "pen") continue
    drawSaved(ctx, stroke)
  }
  paintTextBoxes(ctx, content.items)
  if (notes) paintNoteGlyphs(ctx, content.items)
}

// Draws all the ink on a canvas that already holds the page, for a picture.
// The highlights multiply onto the page like they do on the screen.
export function paintOnPage(canvas: HTMLCanvasElement, content: PageInk, pixelsPerUnit: number, matrix: Matrix = IDENTITY): void {
  const ctx = canvas.getContext("2d")
  if (!ctx) return
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  const [a, b, c, d, e, f] = matrix
  ctx.setTransform(a * pixelsPerUnit, b * pixelsPerUnit, c * pixelsPerUnit, d * pixelsPerUnit, e * pixelsPerUnit, f * pixelsPerUnit)
  ctx.globalCompositeOperation = "multiply"
  ctx.globalAlpha = HIGHLIGHTER_ALPHA
  for (const stroke of content.strokes) {
    if (stroke.tool !== "highlighter") continue
    drawSaved(ctx, stroke)
  }
  ctx.globalAlpha = 1
  paintTextHighlights(ctx, content.items)
  ctx.globalCompositeOperation = "source-over"
  for (const stroke of content.strokes) {
    if (stroke.tool !== "pen") continue
    drawSaved(ctx, stroke)
  }
  paintTextBoxes(ctx, content.items)
  paintNoteGlyphs(ctx, content.items)
  ctx.setTransform(1, 0, 0, 1, 0, 0)
}

// WHY a shared path: lasso pictures use the same line as pages and live ink.
export function paintSaved(ctx: CanvasRenderingContext2D, stroke: StrokeItem): void {
  drawSaved(ctx, stroke)
}

// Draws the stroke in progress. The transform maps page units to the pixels
// of the live canvas.
export function paintLive(ctx: CanvasRenderingContext2D, points: FlatPoints, width: number, color: string, highlighter: boolean, shape?: ShapeKind, alpha?: number): void {
  paintLine(ctx, points, width, color, highlighter, shape, 0, undefined, alpha)
}
