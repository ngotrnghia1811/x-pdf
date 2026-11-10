import { highlightRects } from "../ink/item-geometry"
import type { PageItem } from "../ink/page-items"
import { lineCommands, type LineCommand } from "../ink/stroke-line"
import { strokePoints, strokeShape, type StrokeItem } from "../ink/stroke-model"
import { LINE_COLOR, LINE_WIDTH, templateLines } from "../viewer/template-art"
import type { TemplateKind } from "../pages/page-model"

// PDF content for the ink and for the lines of a template page. Pure code.
//
// WHY vector paths: the ink stays sharp at any zoom, and a reader app can
// still select the text below it. The paths are the same shapes as on the
// screen (viewer/ink-paint.ts), so an export looks like the page that the user
// drew on.

export type PdfMatrix = [number, number, number, number, number, number]

// The most digits after the point. 0.01 of a page unit is 0.004 mm.
const DIGITS = 2

export function num(value: number): string {
  const rounded = Math.round(value * 10 ** DIGITS) / 10 ** DIGITS
  // WHY the test for zero: "-0" is not a valid number in a content stream.
  return rounded === 0 ? "0" : String(rounded)
}

// "#1f4fbf" gives "0.122 0.31 0.749". A bad value gives black.
export function colorOperands(hex: string): string {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex)
  if (!m) return "0 0 0"
  return [m[1], m[2], m[3]].map((part) => String(Math.round((parseInt(part as string, 16) / 255) * 1000) / 1000)).join(" ")
}

// The outline of one stroke as filled path operators. The curve code of the
// screen draws a quadratic curve from each outline point to the middle of
// the next one. A PDF has no quadratic curve, so each one becomes a cubic
// curve with the same shape.
export function lineOperators(commands: readonly LineCommand[]): string {
  const first = commands[0]
  if (!first) return ""
  let cx = first.x
  let cy = first.y
  const parts: string[] = [`${num(cx)} ${num(cy)} m`]
  for (const command of commands.slice(1)) {
    if (command.op === "Q") {
      parts.push(`${num(cx + ((command.cx - cx) * 2) / 3)} ${num(cy + ((command.cy - cy) * 2) / 3)} ${num(command.x + ((command.cx - command.x) * 2) / 3)} ${num(command.y + ((command.cy - command.y) * 2) / 3)} ${num(command.x)} ${num(command.y)} c`)
    } else parts.push(`${num(command.x)} ${num(command.y)} ${command.op === "M" ? "m" : "l"}`)
    cx = command.x
    cy = command.y
  }
  // WHY a zero-length line: PDF round caps draw a single-point stroke as a dot.
  if (commands.length === 1) parts.push(`${num(cx)} ${num(cy)} l`)
  parts.push("S")
  return parts.join("\n")
}

function strokeOperators(stroke: StrokeItem): string {
  const path = lineOperators(lineCommands(strokePoints(stroke), strokeShape(stroke)))
  return path === "" ? "" : `${colorOperands(stroke.color)} RG\n${num(stroke.width)} w\n1 J\n1 j\n${path}`
}

// The boxes of one text highlight as filled rectangles.
function highlightOperators(item: PageItem): string {
  const rects = highlightRects(item)
  if (rects.length === 0) return ""
  return [`${colorOperands(item.color)} rg`, ...rects.map((r) => `${num(r.x)} ${num(r.y)} ${num(r.width)} ${num(r.height)} re`), "f"].join("\n")
}

// The matrix that maps the ink space to the PDF space of a page.
//
// The ink space is the page as pdf.js shows it at scale 1 with the /Rotate of
// the PDF page: the origin is the top left corner and y goes down. `box` is
// the visible box of the PDF page (the crop box cut by the media box).
// `scale` is the page units for each PDF unit (it is not 1 with a /UserUnit).
export function inkMatrix(box: { x0: number; y0: number; x1: number; y1: number }, pdfRotate: number, scale: number): PdfMatrix {
  const k = scale > 0 && Number.isFinite(scale) ? 1 / scale : 1
  const r = ((pdfRotate % 360) + 360) % 360
  if (r === 90) return [0, k, k, 0, box.x0, box.y0]
  if (r === 180) return [-k, 0, 0, k, box.x1, box.y0]
  if (r === 270) return [0, -k, -k, 0, box.x1, box.y1]
  return [k, 0, 0, -k, box.x0, box.y1]
}

// The content of the ink of one page: first the highlighter strokes and the
// text highlights, then the pen strokes, like the screen. `highlighterState` is
// the name of the graphics state with the opacity of the highlighter, for
// example "/GInk". Returns "" when no stroke or highlight makes a path.
export function inkContent(strokes: readonly StrokeItem[], matrix: PdfMatrix, highlighterState: string, items: readonly PageItem[] = []): string {
  const highlighters = [...strokes.filter((s) => s.tool === "highlighter").map(strokeOperators), ...items.filter((i) => i.kind === "hl").map(highlightOperators)].filter(Boolean)
  const pens = strokes.filter((s) => s.tool === "pen").map(strokeOperators).filter(Boolean)
  if (highlighters.length === 0 && pens.length === 0) return ""
  const parts = [`q ${matrix.map(num).join(" ")} cm`]
  if (highlighters.length > 0) parts.push(`q ${highlighterState} gs`, ...highlighters, "Q")
  parts.push(...pens, "Q")
  return parts.join("\n")
}

// The lines of a lined or grid page in the PDF space of a new page, which has
// its origin at the bottom left corner. A blank page gives "".
export function templateContent(kind: TemplateKind, width: number, height: number): string {
  const lines = templateLines(kind, width, height)
  if (lines.length === 0) return ""
  const parts = [`q ${colorOperands(LINE_COLOR)} RG ${num(LINE_WIDTH)} w`]
  for (const line of lines) parts.push(`${num(line.x1)} ${num(height - line.y1)} m ${num(line.x2)} ${num(height - line.y2)} l`)
  parts.push("S", "Q")
  return parts.join("\n")
}
