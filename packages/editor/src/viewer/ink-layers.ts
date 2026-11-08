import type { StrokeItem } from "../ink/stroke-model"
import type { Matrix } from "../pages/rotation"
import { hasHighlighter, paintHighlights, paintPens } from "./ink-paint"

// The two ink canvases of a page or a small picture: the highlight canvas
// (the page multiplies it onto the PDF) and the pen canvas above it.
//
// WHY the highlight canvas keeps the size 0 when the page has no highlight:
// a canvas costs memory. Most pages have no highlighter stroke, and the iPad
// mini 5 has little memory.

export class InkLayers {
  readonly highlight = document.createElement("canvas")
  readonly pen = document.createElement("canvas")

  constructor(highlightClass: string, penClass: string) {
    this.highlight.className = highlightClass
    this.pen.className = penClass
  }

  // Sizes the canvases to `width` x `height` pixels and draws the strokes.
  paint(strokes: readonly StrokeItem[], pixelsPerUnit: number, matrix: Matrix, width: number, height: number): void {
    if (this.pen.width !== width) this.pen.width = width
    if (this.pen.height !== height) this.pen.height = height
    paintPens(this.pen, strokes, pixelsPerUnit, matrix)
    const lit = hasHighlighter(strokes)
    const wide = lit ? width : 0
    const high = lit ? height : 0
    if (this.highlight.width !== wide) this.highlight.width = wide
    if (this.highlight.height !== high) this.highlight.height = high
    if (lit) paintHighlights(this.highlight, strokes, pixelsPerUnit, matrix)
  }

  pixels(): number {
    return this.pen.width * this.pen.height + this.highlight.width * this.highlight.height
  }

  free(): void {
    for (const canvas of [this.pen, this.highlight]) {
      canvas.width = 0
      canvas.height = 0
    }
  }
}
