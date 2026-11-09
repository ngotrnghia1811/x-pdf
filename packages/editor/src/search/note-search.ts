import { textLines, type Rect } from "../ink/item-geometry"
import { NOTE_UNITS, type PageItem } from "../ink/page-items"
import { LINE_HEIGHT, textWidth, type TextLine } from "../ink/text-layout"
import { rotatePoint, type Rotation, type Size } from "../pages/rotation"
import type { MarkRect } from "./mark-rects"
import { foldWithMap } from "./page-text"

// The search in the notes of the user: the text of the text boxes and of the
// comments (Q-A 18.6 "search user note", Q-A 19.2 line 4). Pure code.
//
// WHY the text of the layout: the screen wraps a text box from the NFC text
// with LF breaks and no tabs (text-layout.ts). A match counted in that same
// text maps to the wrapped lines, so the mark covers the matched letters.
//
// Handwriting is not searched. There is no OCR (Q-A 9.4).

export interface NoteMatch {
  itemId: string
  kind: "text" | "note"
  // The range of the match in noteText(item.text).
  from: number
  to: number
}

// The text as the layout reads it.
export function noteText(text: string): string {
  return text.normalize("NFC").replace(/\r\n?/g, "\n").replace(/\t/g, " ")
}

// The matches of a folded query (page-text.ts foldQuery) in the text boxes and
// the comments of one page, in the order of the items. Case, accents and runs
// of white space do not count, like the search in the PDF text.
export function findNoteMatches(items: readonly PageItem[], folded: string): NoteMatch[] {
  const found: NoteMatch[] = []
  if (folded === "") return found
  for (const item of items) {
    if (item.kind !== "text" && item.kind !== "note") continue
    const text = noteText(item.text)
    const { folded: haystack, map } = foldWithMap(text)
    let from = 0
    for (;;) {
      const start = haystack.indexOf(folded, from)
      if (start < 0) break
      const end = start + folded.length
      const first = map[start]
      const last = map[end - 1]
      if (first === undefined || last === undefined) break
      found.push({ itemId: item.id, kind: item.kind, from: first, to: last + 1 })
      from = end
    }
  }
  return found
}

// The start of each wrapped line in the text. WHY a search from the end of the
// line before: the wrap drops only spaces and line breaks between two lines.
export function lineStarts(text: string, lines: readonly TextLine[]): number[] {
  const starts: number[] = []
  let cursor = 0
  for (const line of lines) {
    if (line.text === "") {
      starts.push(cursor)
      continue
    }
    const at = text.indexOf(line.text, cursor)
    const start = at < 0 ? cursor : at
    starts.push(start)
    cursor = start + line.text.length
  }
  return starts
}

// The boxes of one match in the unrotated page, in page units. A comment gives
// the box of its icon. A text box gives one box for each line that the match
// touches. If no line holds the match, the whole text box stands for it.
export function noteMatchRects(item: PageItem, match: NoteMatch): Rect[] {
  if (item.kind === "note") return [{ x: item.x, y: item.y, width: NOTE_UNITS, height: NOTE_UNITS }]
  const lines = textLines(item)
  const starts = lineStarts(noteText(item.text), lines)
  const height = LINE_HEIGHT * item.size
  const rects: Rect[] = []
  lines.forEach((line, index) => {
    const start = starts[index] as number
    const from = Math.max(match.from, start)
    const to = Math.min(match.to, start + line.text.length)
    if (to <= from) return
    const x0 = textWidth(line.text.slice(0, from - start), item.size)
    const x1 = textWidth(line.text.slice(0, to - start), item.size)
    rects.push({ x: item.x + x0, y: item.y + index * height, width: x1 - x0, height })
  })
  if (rects.length > 0) return rects
  return [{ x: item.x, y: item.y, width: item.w, height: lines.length * height }]
}

// A box of the unrotated page as the page shows it (the turn of the page).
export function shownMarkRect(rotation: Rotation, size: Size, rect: Rect): MarkRect {
  const corners = [
    rotatePoint(rotation, size, { x: rect.x, y: rect.y }),
    rotatePoint(rotation, size, { x: rect.x + rect.width, y: rect.y + rect.height }),
  ]
  const [a, b] = corners as [{ x: number; y: number }, { x: number; y: number }]
  const x = Math.min(a.x, b.x)
  const y = Math.min(a.y, b.y)
  return { x, y, width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) }
}
