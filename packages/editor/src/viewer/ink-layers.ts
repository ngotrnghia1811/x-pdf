import type { PageInk } from "../ink/page-items"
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

  // Sizes the canvases to `width` x `height` pixels and draws the ink. A
  // picture (`notes`) also draws a small note for each comment. The page shows
  // a comment as a button instead.
  paint(content: PageInk, pixelsPerUnit: number, matrix: Matrix, width: number, height: number, notes = false): void {
    if (this.pen.width !== width) this.pen.width = width
    if (this.pen.height !== height) this.pen.height = height
    paintPens(this.pen, content, pixelsPerUnit, matrix, notes)
    const lit = hasHighlighter(content)
    const wide = lit ? width : 0
    const high = lit ? height : 0
    if (this.highlight.width !== wide) this.highlight.width = wide
    if (this.highlight.height !== high) this.highlight.height = high
    if (lit) paintHighlights(this.highlight, content, pixelsPerUnit, matrix)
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
