import type { PageItem } from "../ink/page-items"
import type { PageEntry } from "../pages/page-model"
import { findNoteMatches, type NoteMatch } from "./note-search"
import { foldQuery } from "./page-text"
import type { CurrentMatch, SearchState } from "./search-engine"

// The search in the notes of the open PDF (Q-A 19.2 line 4). Pure code.
//
// It looks at the text boxes and the comments of every page in the page list,
// in page order. A page of any kind can hold a note, so it skips no page. The
// items sit in memory already, so there is no background reading.
//
// WHY a cursor that moves only on a user action (a new query, Next, Previous):
// a text box that the user types in can lose its match. The view must not jump
// to another page then.

export interface NoteSource {
  items(entry: PageEntry): readonly PageItem[]
}

export class NoteEngine {
  private pages: PageEntry[] = []
  private readonly matches = new Map<string, NoteMatch[]>()
  private queryText = ""
  private folded = ""
  private cursor: CurrentMatch | null = null
  private cursorVersionValue = 0

  constructor(
    private readonly source: NoteSource,
    private readonly changed: () => void,
  ) {}

  setPages(entries: readonly PageEntry[]): void {
    this.pages = [...entries]
    this.matches.clear()
    for (const entry of this.pages) this.matchPage(entry)
    this.keepCursor()
    this.changed()
  }

  setQuery(query: string): void {
    this.queryText = query
    this.folded = foldQuery(query)
    this.matches.clear()
    for (const entry of this.pages) this.matchPage(entry)
    this.moveCursor(this.firstMatch(), true)
    this.changed()
  }

  // The items of one page changed (a local or a remote edit).
  refreshPage(pageId: string): void {
    if (this.folded === "") return
    const entry = this.pages.find((page) => page.id === pageId)
    if (!entry) return
    this.matchPage(entry)
    this.keepCursor()
    this.changed()
  }

  // The user switched to this search: the first match is the current match.
  restart(): void {
    this.moveCursor(this.firstMatch(), true)
    this.changed()
  }

  private matchPage(entry: PageEntry): void {
    const found = this.folded === "" ? [] : findNoteMatches(this.source.items(entry), this.folded)
    if (found.length > 0) this.matches.set(entry.id, found)
    else this.matches.delete(entry.id)
  }

  private firstMatch(): CurrentMatch | null {
    for (const entry of this.pages) if (this.matches.get(entry.id)) return { pageId: entry.id, index: 0 }
    return null
  }

  private moveCursor(next: CurrentMatch | null, announce: boolean): void {
    const same = this.cursor?.pageId === next?.pageId && this.cursor?.index === next?.index
    this.cursor = next
    if (announce && !same) this.cursorVersionValue += 1
  }

  // After an edit: keep the cursor on its page if the page still has a match,
  // else take the first match. The view does not scroll for this move.
  private keepCursor(): void {
    if (!this.cursor) {
      this.moveCursor(this.firstMatch(), false)
      return
    }
    const list = this.matches.get(this.cursor.pageId)
    if (list && list.length > 0) {
      this.moveCursor({ pageId: this.cursor.pageId, index: Math.min(this.cursor.index, list.length - 1) }, false)
      return
    }
    this.moveCursor(this.firstMatch(), false)
  }

  matchesOf(pageId: string): readonly NoteMatch[] {
    return this.matches.get(pageId) ?? []
  }

  get current(): CurrentMatch | null {
    return this.cursor
  }

  // Grows when the user moves the current match. The view scrolls to it.
  get cursorVersion(): number {
    return this.cursorVersionValue
  }

  next(): void {
    this.step(1)
  }

  previous(): void {
    this.step(-1)
  }

  select(pageId: string, index: number): void {
    if (!this.matches.get(pageId)?.[index]) return
    this.cursor = { pageId, index }
    this.cursorVersionValue += 1
    this.changed()
  }

  private step(direction: 1 | -1): void {
    const all: CurrentMatch[] = []
    for (const entry of this.pages) (this.matches.get(entry.id) ?? []).forEach((_m, index) => all.push({ pageId: entry.id, index }))
    if (all.length === 0) return
    const at = this.cursor ? all.findIndex((m) => m.pageId === this.cursor?.pageId && m.index === this.cursor?.index) : -1
    const to = at < 0 ? (direction === 1 ? 0 : all.length - 1) : (at + direction + all.length) % all.length
    this.moveCursor(all[to] ?? null, true)
    this.changed()
  }

  state(): SearchState {
    let total = 0
    let current = 0
    for (const entry of this.pages) {
      const found = this.matches.get(entry.id)
      if (this.cursor && this.cursor.pageId === entry.id) current = total + this.cursor.index + 1
      total += found?.length ?? 0
    }
    return { query: this.queryText, total, current: total === 0 ? 0 : current, reading: false, noText: false, waiting: false }
  }
}
