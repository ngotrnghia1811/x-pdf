import { HIGHLIGHTER_ALPHA } from "../app/presets"
import { highlightRects, textLines } from "../ink/item-geometry"
import { NOTE_UNITS, type PageItem } from "../ink/page-items"
import { BASELINE, LINE_HEIGHT } from "../ink/text-layout"
import { FONT_FAMILY, fontReady } from "./note-font"

// Draws the items of a page on a canvas whose transform maps page units to
// pixels (ink-paint.ts sets it). Pure drawing: no state.

// The text boxes. WHY no kerning: the wrap of the box (ink/text-layout.ts)
// adds the advance width of each letter, and the Export does the same.
export function paintTextBoxes(ctx: CanvasRenderingContext2D, items: readonly PageItem[]): void {
  // WHY: before the font is ready, a canvas would draw a fallback font. The
  // pages paint again when the font arrives (note-font.ts).
  if (!fontReady()) return
  ctx.textBaseline = "alphabetic"
  ctx.textAlign = "left"
  if ("fontKerning" in ctx) ctx.fontKerning = "none"
  if ("textRendering" in ctx) ctx.textRendering = "optimizeSpeed"
  for (const item of items) {
    if (item.kind !== "text" || item.text === "") continue
    ctx.font = `${item.size}px ${FONT_FAMILY}`
    ctx.fillStyle = item.color
    textLines(item).forEach((line, index) => {
      if (line.text.trim() === "") return
      ctx.fillText(line.text, item.x, item.y + (BASELINE + index * LINE_HEIGHT) * item.size)
    })
  }
}

// The text highlights. They go on the highlight canvas, which the page
// multiplies onto the PDF, so the words stay readable.
export function paintTextHighlights(ctx: CanvasRenderingContext2D, items: readonly PageItem[]): void {
  ctx.globalAlpha = HIGHLIGHTER_ALPHA
  for (const item of items) {
    if (item.kind !== "hl") continue
    ctx.fillStyle = item.color
    for (const rect of highlightRects(item)) ctx.fillRect(rect.x, rect.y, rect.width, rect.height)
  }
  ctx.globalAlpha = 1
}

// A small note on a picture of a page (Screenshot, side panel). On the screen
// a comment is a button (viewer/item-tools.ts), not a drawing.
export function paintNoteGlyphs(ctx: CanvasRenderingContext2D, items: readonly PageItem[]): void {
  for (const item of items) {
    if (item.kind !== "note") continue
    const size = NOTE_UNITS
    ctx.fillStyle = "#f5c542"
    ctx.strokeStyle = "#7a5b00"
    ctx.lineWidth = Math.max(0.6, size / 16)
    ctx.beginPath()
    ctx.rect(item.x, item.y, size, size)
    ctx.fill()
    ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(item.x + size * 0.25, item.y + size * 0.4)
    ctx.lineTo(item.x + size * 0.75, item.y + size * 0.4)
    ctx.moveTo(item.x + size * 0.25, item.y + size * 0.65)
    ctx.lineTo(item.x + size * 0.6, item.y + size * 0.65)
    ctx.stroke()
  }
}
