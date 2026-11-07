import { hasWords, queryWords } from "../app/fold-text"

// The search box of Settings (Q-A 7.4 line 4), like x-editor
// settings-search-logic.ts. Pure code.
//
// - Each word of the query must be in the text of a row, in any order. Case
//   and accents do not count.
// - A section whose title matches shows all its rows.
// - A section with no matching row and no matching title hides.

export interface SectionText {
  title: string
  rows: string[]
}

export interface SectionMatch {
  shown: boolean
  rows: boolean[]
}

export function filterSettings(sections: readonly SectionText[], query: string): SectionMatch[] {
  const words = queryWords(query)
  return sections.map((section) => {
    if (words.length === 0 || hasWords(section.title, words)) return { shown: true, rows: section.rows.map(() => true) }
    const rows = section.rows.map((row) => hasWords(row, words))
    return { shown: rows.some(Boolean), rows }
  })
}

export function noMatchText(query: string): string {
  return `No match for "${query.trim()}".`
}
