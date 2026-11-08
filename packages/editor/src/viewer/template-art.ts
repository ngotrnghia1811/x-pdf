import type { TemplateKind } from "../pages/page-model"
import { rotationMatrix, type Rotation } from "../pages/rotation"

// The lines of a lined or grid page. x-pdf draws them on a canvas. They are
// not PDF bytes (Q-A 10.2).
//
// All values are in page units (1/72 inch, like a PDF point).
// - Lined: a line every 22.7 units (8 mm). The first line is 56.7 units
//   (20 mm) from the top. The last line is 28.3 units (10 mm) from the bottom.
// - Grid: a line every 14.2 units (5 mm), both ways, from the top left corner.
// - The lines are 0.6 unit wide, light grey blue.

export const LINED_GAP = 22.7
export const LINED_TOP = 56.7
export const LINED_BOTTOM = 28.3
export const GRID_GAP = 14.2
export const LINE_WIDTH = 0.6
export const LINE_COLOR = "#c8d2e0"

export interface Line {
  x1: number
  y1: number
  x2: number
  y2: number
}

// The lines of a page of the given size. A blank page has none.
export function templateLines(kind: TemplateKind, width: number, height: number): Line[] {
  const lines: Line[] = []
  if (kind === "lined") {
    for (let y = LINED_TOP; y <= height - LINED_BOTTOM; y += LINED_GAP) lines.push({ x1: 0, y1: y, x2: width, y2: y })
  } else if (kind === "grid") {
    for (let y = GRID_GAP; y < height; y += GRID_GAP) lines.push({ x1: 0, y1: y, x2: width, y2: y })
    for (let x = GRID_GAP; x < width; x += GRID_GAP) lines.push({ x1: x, y1: 0, x2: x, y2: height })
  }
  return lines
}

// Draws the page into a canvas that has the size of the page as shown, after
// the turn. `pixelsPerUnit` is the canvas pixels for each page unit.
//
// `origin` draws an area: the canvas then starts at this point of the page as
// shown (page units). The Screenshot of the lasso uses it.
export function drawTemplate(canvas: HTMLCanvasElement, kind: TemplateKind, width: number, height: number, rotation: Rotation, pixelsPerUnit: number, origin = { x: 0, y: 0 }): void {
  const ctx = canvas.getContext("2d")
  if (!ctx) return
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.fillStyle = "#ffffff"
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  const [a, b, c, d, e, f] = rotationMatrix(rotation, { width, height })
  const p = pixelsPerUnit
  ctx.setTransform(a * p, b * p, c * p, d * p, (e - origin.x) * p, (f - origin.y) * p)
  ctx.strokeStyle = LINE_COLOR
  ctx.lineWidth = LINE_WIDTH
  ctx.beginPath()
  for (const line of templateLines(kind, width, height)) {
    ctx.moveTo(line.x1, line.y1)
    ctx.lineTo(line.x2, line.y2)
  }
  ctx.stroke()
}
