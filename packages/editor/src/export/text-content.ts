import { textLines } from "../ink/item-geometry"
import type { PageItem } from "../ink/page-items"
import { BASELINE, LINE_HEIGHT } from "../ink/text-layout"
import { colorOperands, num, type PdfMatrix } from "./ink-content"

// PDF content for the text boxes of one page. Pure code.
//
// WHY real text and not paths: the user can select and search the words in
// Preview (the brief of unit 3.1). The words use the subset of Noto Sans that
// the export embeds. The lines are the lines of the screen (ink/text-layout.ts).
//
// The content sits in the ink space like the strokes, so the same matrix
// puts it on the page. That space has its y axis down. The text matrix
// "1 0 0 -1" turns the letters up again.

// `fontName` is the name of the font in the resources of the page, for example
// "/F1". `encode` gives the hex string of the glyphs of a line, for example
// "<0123>". Returns "" when no text box holds a visible letter.
export function textContent(items: readonly PageItem[], matrix: PdfMatrix, fontName: string, encode: (text: string) => string): string {
  const parts: string[] = []
  for (const item of items) {
    if (item.kind !== "text" || item.text.trim() === "") continue
    const lines: string[] = []
    textLines(item).forEach((line, index) => {
      if (line.text.trim() === "") return
      const y = item.y + (BASELINE + index * LINE_HEIGHT) * item.size
      lines.push(`BT ${fontName} ${num(item.size)} Tf 1 0 0 -1 ${num(item.x)} ${num(y)} Tm ${encode(line.text)} Tj ET`)
    })
    if (lines.length > 0) parts.push(`${colorOperands(item.color)} rg`, ...lines)
  }
  if (parts.length === 0) return ""
  return [`q ${matrix.map(num).join(" ")} cm`, ...parts, "Q"].join("\n")
}

// True when some text box has a letter to write.
export function hasText(items: readonly PageItem[]): boolean {
  return items.some((item) => item.kind === "text" && item.text.trim() !== "")
}
