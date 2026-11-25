import { foldText } from "../app/fold-text"

// The text of one page for the search, and the matches in it. Pure code.
//
// WHY a map from the folded text to the original text: folding drops accents
// and changes case, and it can change the length of the text. A match in the
// folded text must still find the text item and the characters in it.

// A text item of pdf.js, with only the fields that the search needs.
export interface TextItemLite {
  str: string
  hasEOL: boolean
  // The text matrix of the item in PDF space.
  transform: readonly number[]
  // The width of the item in page units.
  width: number
}

export interface PageText {
  // The text of all items, folded: no case, no accents, one space for any
  // run of white space.
  folded: string
  // For each character of `folded`: the index of its character in the
  // original text.
  map: Uint32Array
  // The start and the end of each item in the original text: s0, e0, s1, e1, ...
  spans: Uint32Array
}

// A part of one text item that a match covers. `from` and `to` count
// characters of the item text.
export interface ItemRange {
  item: number
  from: number
  to: number
}

export interface Match {
  start: number // in `folded`
  end: number // in `folded`, not included
}

export function foldWithMap(original: string): { folded: string; map: number[] } {
  let folded = ""
  const map: number[] = []
  let index = 0
  let lastWasSpace = false
  for (const char of original) {
    const part = /^\s$/u.test(char) ? " " : foldText(char)
    for (const unit of part) {
      if (unit === " ") {
        if (lastWasSpace) continue
        lastWasSpace = true
      } else {
        lastWasSpace = false
      }
      folded += unit
      // One entry for each UTF-16 unit of `folded`, so the indexes match.
      for (let i = 0; i < unit.length; i++) map.push(index)
    }
    index += char.length
  }
  return { folded, map }
}

// The text of all items of a page, and the start and the end of each item in it.
// WHY one function: the search in a PDF and the content search of the file
// list (unit 4.13) must join the items in the same way, so that both find the
// same words (Q-A 2:18.3 line 1).
export function joinItems(items: readonly TextItemLite[]): { original: string; spans: number[] } {
  let original = ""
  const spans: number[] = []
  for (const item of items) {
    const start = original.length
    original += item.str
    spans.push(start, original.length)
    // WHY a space at the end of a line: the last word of a line and the first
    // word of the next line are two words.
    if (item.hasEOL) original += " "
  }
  return { original, spans }
}

export function buildPageText(items: readonly TextItemLite[]): PageText {
  const { original, spans } = joinItems(items)
  const { folded, map } = foldWithMap(original)
  return { folded, map: Uint32Array.from(map), spans: Uint32Array.from(spans) }
}

// The query as it is compared: folded, with one space between words.
export function foldQuery(query: string): string {
  return foldWithMap(query).folded.trim()
}

// The non-overlapping matches of a folded query, from the start of the text.
// WHY `Pick`: the content search keeps only the folded text of a page.
export function findMatches(text: Pick<PageText, "folded">, folded: string): Match[] {
  const matches: Match[] = []
  if (folded === "") return matches
  let from = 0
  for (;;) {
    const start = text.folded.indexOf(folded, from)
    if (start < 0) return matches
    matches.push({ start, end: start + folded.length })
    from = start + folded.length
  }
}

// The parts of the text items that a match covers.
export function matchRanges(text: PageText, match: Match): ItemRange[] {
  const first = text.map[match.start]
  const last = text.map[match.end - 1]
  if (first === undefined || last === undefined) return []
  const end = last + 1
  const ranges: ItemRange[] = []
  for (let item = 0; item * 2 < text.spans.length; item++) {
    const s = text.spans[item * 2] as number
    const e = text.spans[item * 2 + 1] as number
    if (e <= first || s >= end) continue
    ranges.push({ item, from: Math.max(first, s) - s, to: Math.min(end, e) - s })
  }
  return ranges
}
