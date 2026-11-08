import { matchRects, type MarkRect } from "./mark-rects"
import type { TextItemLite } from "./page-text"

// Reuse the search geometry. Like search, widths inside a PDF text run are
// estimates. Keep the PDF's reading order, including on a turned page.
export interface Word extends MarkRect {
  text: string
  lineEnd: boolean
}

export function pageWords(items: readonly TextItemLite[], transform: readonly number[]): Word[] {
  const words: Word[] = []
  items.forEach((item, index) => {
    const matches = [...item.str.matchAll(/\S+/gu)]
    matches.forEach((match, n) => {
      const from = match.index
      const rect = matchRects(items, [{ item: index, from, to: from + match[0].length }], transform)[0]
      if (rect && rect.width > 0 && rect.height > 0) words.push({ ...rect, text: match[0], lineEnd: item.hasEOL && n === matches.length - 1 })
    })
  })
  return words
}

// No distant snap: starting in an empty part of a page selects nothing.
export function wordAt(words: readonly Word[], x: number, y: number, slop = 0): number {
  return words.findIndex((w) => x >= w.x - slop && x <= w.x + w.width + slop && y >= w.y - slop && y <= w.y + w.height + slop)
}

export function nearestWord(words: readonly Word[], x: number, y: number): number {
  let best = -1
  let distance = Infinity
  words.forEach((w, index) => {
    const dx = Math.max(w.x - x, 0, x - w.x - w.width)
    const dy = Math.max(w.y - y, 0, y - w.y - w.height)
    const d = dx * dx + dy * dy
    if (d < distance) { best = index; distance = d }
  })
  return best
}

export function selectedWords(words: readonly Word[], from: number, to: number): { boxes: number[]; text: string } | null {
  if (from < 0 || to < 0 || from >= words.length || to >= words.length) return null
  const picked = words.slice(Math.min(from, to), Math.max(from, to) + 1)
  return {
    boxes: picked.flatMap((w) => [w.x, w.y, w.width, w.height]),
    text: picked.map((w, i) => w.text + (i === picked.length - 1 ? "" : w.lineEnd ? "\n" : " ")).join(""),
  }
}
