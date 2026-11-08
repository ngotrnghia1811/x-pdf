import { matchRects, type MarkRect } from "./mark-rects"
import type { TextItemLite } from "./page-text"

// Reuse the search geometry. Like search, widths inside a PDF text run are
// estimates. Keep the PDF's reading order, including on a turned page.
export interface Word extends MarkRect {
  text: string
  lineEnd: boolean
}

export function pageWords(items: readonly TextItemLite[], transform: readonly number[], measure?: (text: string) => number): Word[] {
  const words: Word[] = []
  items.forEach((item, index) => {
    const matches = [...item.str.matchAll(/\S+/gu)]
    matches.forEach((match, n) => {
      const from = match.index
      const rect = matchRects(items, [{ item: index, from, to: from + match[0].length }], transform, measure)[0]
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

// The share of the smaller length that two ranges have in common.
function overlap(a0: number, a1: number, b0: number, b1: number): number {
  const small = Math.min(a1 - a0, b1 - b0)
  return small > 0 ? Math.max(0, Math.min(a1, b1) - Math.max(a0, b0)) / small : 0
}

// WHY: one bar per line, like a marker, and not one box per word with gaps.
// Two words in reading order join when they sit on one line (horizontal text)
// or in one column (a turned page), with at most a wide word gap between them.
function sameLine(a: MarkRect, b: MarkRect): boolean {
  const flat = overlap(a.y, a.y + a.height, b.y, b.y + b.height) >= 0.6
  const gapX = Math.max(a.x, b.x) - Math.min(a.x + a.width, b.x + b.width)
  if (flat && gapX <= 1.5 * Math.max(a.height, b.height)) return true
  const tall = overlap(a.x, a.x + a.width, b.x, b.x + b.width) >= 0.6
  const gapY = Math.max(a.y, b.y) - Math.min(a.y + a.height, b.y + b.height)
  return tall && gapY <= 1.5 * Math.max(a.width, b.width)
}

export function lineBars(picked: readonly Word[]): MarkRect[] {
  const bars: MarkRect[] = []
  picked.forEach((word, index) => {
    const last = bars[bars.length - 1]
    const before = picked[index - 1]
    if (last && before && !before.lineEnd && sameLine(before, word)) {
      const x = Math.min(last.x, word.x)
      const y = Math.min(last.y, word.y)
      bars[bars.length - 1] = { x, y, width: Math.max(last.x + last.width, word.x + word.width) - x, height: Math.max(last.y + last.height, word.y + word.height) - y }
      return
    }
    bars.push({ x: word.x, y: word.y, width: word.width, height: word.height })
  })
  return bars
}

export function selectedWords(words: readonly Word[], from: number, to: number): { boxes: number[]; text: string } | null {
  if (from < 0 || to < 0 || from >= words.length || to >= words.length) return null
  const picked = words.slice(Math.min(from, to), Math.max(from, to) + 1)
  return {
    boxes: lineBars(picked).flatMap((w) => [w.x, w.y, w.width, w.height]),
    text: picked.map((w, i) => w.text + (i === picked.length - 1 ? "" : w.lineEnd ? "\n" : " ")).join(""),
  }
}
