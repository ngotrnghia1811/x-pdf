import type { NoteMatch } from "./note-search"
import { noteText } from "./note-search"
import type { ItemRange, TextItemLite } from "./page-text"
import type { CurrentMatch } from "./search-engine"

export interface SearchRow extends CurrentMatch {
  pageNumber: number
  before: string
  match: string
  after: string
}

export function matchContext(text: string, from: number, to: number): Pick<SearchRow, "before" | "match" | "after"> {
  const start = Math.max(0, from - 32)
  const end = Math.min(text.length, to + 48)
  const clean = (part: string): string => part.replace(/\s+/g, " ")
  return {
    before: (start > 0 ? "…" : "") + clean(text.slice(start, from)),
    match: clean(text.slice(from, to)),
    after: clean(text.slice(to, end)) + (end < text.length ? "…" : ""),
  }
}

export function pdfSearchRows(pageId: string, pageNumber: number, items: readonly TextItemLite[], matches: readonly ItemRange[][]): SearchRow[] {
  let text = ""
  const starts: number[] = []
  for (const item of items) {
    starts.push(text.length)
    text += item.str + (item.hasEOL ? " " : "")
  }
  return matches.map((ranges, index) => {
    const first = ranges[0]
    const last = ranges[ranges.length - 1]
    const from = first ? (starts[first.item] ?? 0) + first.from : 0
    const to = last ? (starts[last.item] ?? 0) + last.to : from
    return { pageId, pageNumber, index, ...matchContext(text, from, to) }
  })
}

export function noteSearchRows(pageId: string, pageNumber: number, texts: ReadonlyMap<string, string>, matches: readonly NoteMatch[]): SearchRow[] {
  return matches.map((match, index) => ({ pageId, pageNumber, index, ...matchContext(noteText(texts.get(match.itemId) ?? ""), match.from, match.to) }))
}

export function rowWindow(total: number, scrollTop: number, height: number, rowHeight: number): { start: number; end: number } {
  const start = Math.max(0, Math.floor(scrollTop / rowHeight) - 3)
  return { start: Math.min(total, start), end: Math.min(total, Math.ceil((scrollTop + height) / rowHeight) + 3) }
}
