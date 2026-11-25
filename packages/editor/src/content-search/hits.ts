import { foldWithMap, findMatches, foldQuery } from "../search/page-text"
import { compareNames } from "../library/names"
import type { FilePlan } from "./page-plan"

// The matches of the content search in the text of the PDFs (unit 4.13, Q-A 2:18.2 line 2 and
// Q-A 2:18.3 line 1). Pure code.
//
// - It matches as the search inside a PDF does: the same folding (no case, no accents, one
//   space for any run of white space) and the same `findMatches`.
// - A result is one row for each PDF with the number of matches, and up to 3 lines of text
//   around a match. The PDFs with the most matches come first.

export const MAX_LINES = 3
// The characters of context on each side of a match in a line.
const CONTEXT_CHARS = 40
// How many pages keep a map from the folded text to the original text. WHY a limit: a map costs
// 4 bytes for each character, and only the pages of the lines on screen need one.
const MAX_MAPS = 300

export interface IndexedPage {
  original: string
  // Folded with `foldWithMap`, the text that the search reads.
  folded: string
  // For each UTF-16 unit of `folded`: its place in `original`. Built when a line needs it.
  map: Uint32Array | null
}

export interface IndexedText {
  pages: IndexedPage[]
}

export function indexPage(original: string): IndexedPage {
  return { original, folded: foldWithMap(original).folded, map: null }
}

export function indexText(pages: readonly string[]): IndexedText {
  return { pages: pages.map(indexPage) }
}

const held: IndexedPage[] = []

function mapOf(page: IndexedPage): Uint32Array {
  if (page.map) return page.map
  page.map = Uint32Array.from(foldWithMap(page.original).map)
  held.push(page)
  while (held.length > MAX_MAPS) (held.shift() as IndexedPage).map = null
  return page.map
}

// One line of a result: the text around a match, cut in three parts so that the page can
// show the matched word in bold.
export interface ContentLine {
  // The place of the page in the view, from 1.
  view: number
  before: string
  match: string
  after: string
}

export interface ContentHit {
  fileId: string
  count: number
  lines: ContentLine[]
}

// The three parts of the original text around the folded range [start, end).
export function lineAround(page: IndexedPage, start: number, end: number): Omit<ContentLine, "view"> | null {
  const map = mapOf(page)
  const first = map[start]
  const last = map[end - 1]
  if (first === undefined || last === undefined) return null
  const text = page.original
  let matchEnd = last + ((text.codePointAt(last) ?? 0) > 0xffff ? 2 : 1)
  // WHY: a mark that follows the last letter belongs to it, for example an accent in a decomposed letter.
  while (matchEnd < text.length && /^\p{M}$/u.test(text.charAt(matchEnd))) matchEnd += 1
  let before = text.slice(Math.max(0, first - CONTEXT_CHARS), first)
  if (first > CONTEXT_CHARS) {
    // WHY: cut a word that the limit split, so that the line starts at a word.
    const space = before.indexOf(" ")
    before = "…" + (space >= 0 ? before.slice(space + 1) : before)
  }
  let after = text.slice(matchEnd, matchEnd + CONTEXT_CHARS)
  if (text.length > matchEnd + CONTEXT_CHARS) {
    const space = after.lastIndexOf(" ")
    after = (space >= 0 ? after.slice(0, space) : after) + "…"
  }
  return { before, match: text.slice(first, matchEnd), after }
}

// The matches of a file. `folded` is the query as `foldQuery` returns it.
// Null when the file has no match.
export function searchFile(plan: FilePlan, textOf: (sha: string) => IndexedText | undefined, folded: string): ContentHit | null {
  if (folded === "") return null
  let count = 0
  const lines: ContentLine[] = []
  for (const entry of plan.pages) {
    const page = textOf(entry.sha)?.pages[entry.page - 1]
    if (!page) continue
    const matches = findMatches(page, folded)
    count += matches.length
    // The end of the last line on this page, in the folded text. WHY: two matches that sit in
    // one line of context give one line, not two lines with the same text.
    let reached = -1
    for (const match of matches) {
      if (lines.length >= MAX_LINES) break
      if (match.start < reached) continue
      const line = lineAround(page, match.start, match.end)
      if (!line) continue
      lines.push({ view: entry.view, ...line })
      reached = match.end + CONTEXT_CHARS
    }
  }
  return count === 0 ? null : { fileId: plan.fileId, count, lines }
}

// The PDFs with the most matches first. A tie goes by name, then by id.
export function rankHits(hits: readonly ContentHit[], nameOf: (fileId: string) => string): ContentHit[] {
  return [...hits].sort((a, b) => b.count - a.count || compareNames(nameOf(a.fileId), nameOf(b.fileId)) || (a.fileId < b.fileId ? -1 : a.fileId > b.fileId ? 1 : 0))
}

export { foldQuery }
