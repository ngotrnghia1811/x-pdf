import type { PageEntry } from "../pages/page-model"
import { buildPageText, findMatches, foldQuery, matchRanges, type ItemRange, type PageText, type TextItemLite } from "./page-text"

// The search inside the open PDF (Q-A 10.4).
//
// - It searches the text of the PDF pages in view order: the pages of the own
//   PDF and the joined pages. It skips deleted pages and the blank, lined and
//   grid pages. It never looks at the ink.
// - WHY background reading: a PDF of 240 pages on the iPad mini 5 must stay
//   smooth. The engine reads a few pages, then waits, and updates the count
//   after each batch.
// - The text stays in memory for the open PDF only. The engine keeps it in a
//   folded form, and the view asks pdf.js again for the boxes of a page.
//
// The engine has no DOM code, so a test runs it with a fake source.

const BATCH_PAGES = 3
const PAUSE_MS = 24

export interface PageTextSource {
  // The text items of a page, or null when the bytes of its PDF are not on
  // this device yet.
  read(entry: PageEntry): Promise<TextItemLite[] | null>
}

export interface SearchState {
  query: string
  total: number
  // The place of the current match, from 1. 0 when there is no match.
  current: number
  // The engine still reads pages.
  reading: boolean
  // All pages are read, and no page has text.
  noText: boolean
  // Some pages wait for the bytes of their PDF.
  waiting: boolean
}

export interface CurrentMatch {
  pageId: string
  // The index of the match on its page.
  index: number
}

// The key of the text of a page: the same PDF page gives the same text.
export function textKey(entry: PageEntry): string | null {
  if (entry.source.kind === "own") return `own:${entry.source.n}`
  if (entry.source.kind === "joined") return `${entry.source.sha256}:${entry.source.n}`
  return null
}

export class SearchEngine {
  private pages: PageEntry[] = []
  private readonly texts = new Map<string, PageText>()
  private readonly blocked = new Set<string>()
  private readonly matches = new Map<string, ItemRange[][]>()
  private queryText = ""
  private folded = ""
  private cursor: CurrentMatch | null = null
  private cursorVersionValue = 0
  private running = false
  private preferred: string | null = null
  private dead = false
  private timer: ReturnType<typeof setTimeout> | null = null

  constructor(
    private readonly source: PageTextSource,
    private readonly changed: () => void,
  ) {}

  // ---- Input --------------------------------------------------------------

  setPages(entries: readonly PageEntry[]): void {
    this.pages = entries.filter((entry) => textKey(entry) !== null)
    const ids = new Set(this.pages.map((entry) => entry.id))
    for (const id of [...this.matches.keys()]) if (!ids.has(id)) this.matches.delete(id)
    for (const entry of this.pages) if (!this.matches.has(entry.id)) this.matchPage(entry)
    if (this.cursor && !this.matches.get(this.cursor.pageId)?.[this.cursor.index]) this.moveCursor(this.firstMatch())
    this.start()
    this.changed()
  }

  setQuery(query: string): void {
    this.queryText = query
    this.folded = foldQuery(query)
    this.matches.clear()
    for (const entry of this.pages) this.matchPage(entry)
    this.moveCursor(this.firstMatch())
    this.start()
    this.changed()
  }

  // The bytes of a PDF arrived: try the pages that waited for them.
  retry(): void {
    if (this.blocked.size === 0) return
    this.blocked.clear()
    this.start()
  }

  // Reads the text of this page before the other pages (unit 4.13, Q-A 2:18.2 line 3).
  // WHY: the file list opens the PDF at the page of a match. The marks of that page must
  // show at once, also in a PDF of many pages.
  prefer(pageId: string | null): void {
    this.preferred = pageId
  }

  destroy(): void {
    this.dead = true
    if (this.timer) clearTimeout(this.timer)
    this.texts.clear()
    this.matches.clear()
  }

  // ---- Matches -------------------------------------------------------------

  private matchPage(entry: PageEntry): void {
    const key = textKey(entry)
    const text = key === null ? undefined : this.texts.get(key)
    if (!text || this.folded === "") {
      this.matches.delete(entry.id)
      return
    }
    const found = findMatches(text, this.folded).map((match) => matchRanges(text, match))
    if (found.length > 0) this.matches.set(entry.id, found)
    else this.matches.delete(entry.id)
  }

  private firstMatch(): CurrentMatch | null {
    for (const entry of this.pages) if (this.matches.get(entry.id)) return { pageId: entry.id, index: 0 }
    return null
  }

  private moveCursor(next: CurrentMatch | null): void {
    const same = this.cursor?.pageId === next?.pageId && this.cursor?.index === next?.index
    this.cursor = next
    if (!same) this.cursorVersionValue += 1
  }

  // The matches on a page, each as ranges in the text items.
  matchesOf(pageId: string): readonly ItemRange[][] {
    return this.matches.get(pageId) ?? []
  }

  get current(): CurrentMatch | null {
    return this.cursor
  }

  // Grows when the current match changes. The view scrolls to a new current match.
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
    this.moveCursor(all[to] ?? null)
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
    const unread = this.pages.filter((entry) => !this.texts.has(textKey(entry) as string))
    const waiting = unread.some((entry) => this.blocked.has(textKey(entry) as string))
    const reading = this.running && this.folded !== ""
    const hasText = [...this.texts.values()].some((text) => text.folded.trim() !== "")
    return { query: this.queryText, total, current: total === 0 ? 0 : current, reading, waiting, noText: this.folded !== "" && unread.length === 0 && !hasText }
  }

  // ---- Reading -------------------------------------------------------------

  private start(): void {
    if (this.running || this.dead || this.folded === "") return
    void this.run()
  }

  private async run(): Promise<void> {
    this.running = true
    try {
      for (;;) {
        if (this.dead || this.folded === "") return
        const todo = this.pages.filter((entry) => {
          const key = textKey(entry) as string
          return !this.texts.has(key) && !this.blocked.has(key)
        })
        if (todo.length === 0) return
        const first = this.preferred === null ? -1 : todo.findIndex((entry) => entry.id === this.preferred)
        if (first > 0) todo.unshift(...todo.splice(first, 1))
        // WHY the same text for the same PDF page: a joined page can repeat a page.
        for (const entry of todo.slice(0, BATCH_PAGES)) {
          const key = textKey(entry) as string
          if (this.texts.has(key)) continue
          const items = await this.source.read(entry).catch(() => [] as TextItemLite[])
          if (this.dead) return
          if (items === null) {
            this.blocked.add(key)
            continue
          }
          this.texts.set(key, buildPageText(items))
          for (const page of this.pages) if (textKey(page) === key) this.matchPage(page)
        }
        if (!this.cursor) this.moveCursor(this.firstMatch())
        this.changed()
        await new Promise<void>((resolve) => {
          this.timer = setTimeout(resolve, PAUSE_MS)
        })
      }
    } finally {
      this.running = false
      if (!this.dead) this.changed()
    }
  }
}
