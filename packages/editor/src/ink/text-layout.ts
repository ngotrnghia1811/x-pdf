import { ADVANCE_RANGES, ASCENT, DESCENT, UNITS_PER_EM } from "./font-metrics"

// The line wraps of a text box (unit 3.1). Pure code.
//
// WHY a table of advance widths and not the canvas: the screen and the
// exported PDF must break the lines at the same words. Both measure with the
// advance widths of the one font file (Noto Sans Regular), with no kerning
// and no ligatures. The page shows the text with kerning and ligatures off
// (style.css), and the Export embeds the same font.

// The height of a line, in sizes of the font. It is ascent plus descent.
export const LINE_HEIGHT = (ASCENT + DESCENT) / UNITS_PER_EM
// The distance from the top of a line to its baseline, in sizes of the font.
export const BASELINE = ASCENT / UNITS_PER_EM

// WHY: a character that the font lacks shows in another font. Its width is
// not known, so the layout takes the width of a middle letter.
const FALLBACK_ADVANCE = 0.6

const advances = new Map<number, number>()
for (const [start, list] of ADVANCE_RANGES) {
  list.forEach((value, index) => {
    if (value >= 0) advances.set(start + index, value / UNITS_PER_EM)
  })
}

// The width of one code point, in sizes of the font.
export function advanceOf(codePoint: number): number {
  return advances.get(codePoint) ?? FALLBACK_ADVANCE
}

// The width of a text with no line break, in page units.
export function textWidth(text: string, size: number): number {
  let sum = 0
  for (const char of text) sum += advanceOf(char.codePointAt(0) as number)
  return sum * size
}

export interface TextLine {
  text: string
  // The width in page units. Spaces at the end of the line do not count.
  width: number
}

// WHY a hyphen is a break place but not before a digit: it is the rule of the
// line breaking of the browsers, so the box that is being typed in wraps the
// same way (almost always).
function pieces(word: string): string[] {
  const out: string[] = []
  let current = ""
  const chars = [...word]
  chars.forEach((char, index) => {
    current += char
    const next = chars[index + 1]
    if (char === "-" && next !== undefined && !/[0-9]/.test(next) && current.length > 1) {
      out.push(current)
      current = ""
    }
  })
  if (current) out.push(current)
  return out
}

// A line of text split at the width. A word wider than the box breaks by
// character. A new line character ends a line. Trailing spaces hang over the
// edge of the box.
export function wrapText(text: string, size: number, maxWidth: number): TextLine[] {
  const lines: TextLine[] = []
  const limit = Math.max(maxWidth, 0)
  const paragraphs = text.normalize("NFC").replace(/\r\n?/g, "\n").split("\n")
  for (const paragraph of paragraphs) {
    let line = ""
    let lineWidth = 0
    let gap = ""
    const push = (): void => {
      lines.push({ text: line, width: lineWidth })
      line = ""
      lineWidth = 0
    }
    const tokens = paragraph.replace(/\t/g, " ").split(/( +)/)
    for (const token of tokens) {
      if (token === "") continue
      if (token.startsWith(" ")) {
        gap += token
        continue
      }
      for (const piece of pieces(token)) {
        const pieceWidth = textWidth(piece, size)
        const gapWidth = textWidth(gap, size)
        if (lineWidth + gapWidth + pieceWidth <= limit) {
          line += gap + piece
          lineWidth += gapWidth + pieceWidth
          gap = ""
          continue
        }
        if (line !== "") {
          push()
        } else {
          // The spaces at the start of a line stay: the user typed them.
          line = gap
          lineWidth = gapWidth
        }
        gap = ""
        if (line === "" && pieceWidth <= limit) {
          line = piece
          lineWidth = pieceWidth
          continue
        }
        // A piece that is wider than the box: break by character.
        for (const char of piece) {
          const charWidth = textWidth(char, size)
          if (line !== "" && lineWidth + charWidth > limit) push()
          line += char
          lineWidth += charWidth
        }
      }
    }
    // WHY: a paragraph that ends in spaces keeps them in the text, but they
    // hang. The width stays the width of the visible part.
    line += gap
    push()
  }
  return lines
}

// The height of a box with `count` lines, in page units.
export function textHeight(count: number, size: number): number {
  return Math.max(1, count) * LINE_HEIGHT * size
}
