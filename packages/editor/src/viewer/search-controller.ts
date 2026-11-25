import { loadSearchMode, saveSearchMode, type SearchMode } from "../app/prefs"
import type { InkDoc } from "../ink/ink-doc"
import type { PageEntry } from "../pages/page-model"
import { matchRects, type MarkRect } from "../search/mark-rects"
import { NoteEngine } from "../search/note-engine"
import { noteMatchRects, shownMarkRect, type NoteMatch } from "../search/note-search"
import type { TextItemLite } from "../search/page-text"
import { SearchEngine, textKey, type CurrentMatch, type SearchState } from "../search/search-engine"
import { measureText } from "../search/text-measure"
import { noteSearchRows, pdfSearchRows, type SearchRow } from "../search/search-rows"
import type { PageColumn } from "./page-column"
import type { PdfPool } from "./pdf-pool"
import { SearchSection } from "./search-section"
import type { ToolPanel } from "./tool-panel"

// Search inside the open PDF: it joins the engines (search/search-engine.ts
// for the PDF text, search/note-engine.ts for the notes), the Search section
// of the tool panel, and the marks on the pages.
//
// - The marks show only while the tool panel is open.
// - WHY a cache of the text items: the marks need the boxes of the items.
//   The cache lives in memory for the open PDF only and goes with the view.
// - WHY one engine at a time: the switch "PDF text | My notes" picks it. The
//   engine that is off holds no query, so it reads and matches nothing.

export interface SearchControllerOptions {
  pool: PdfPool
  column: PageColumn
  ink: InkDoc
  panel: ToolPanel
  // Esc in the field.
  close(): void
  // The comments that match, and the current one. The view marks their icons.
  noteHits(ids: ReadonlySet<string>, currentId: string | null): void
  // Opens the card of a comment (key, id), or closes the card (null).
  showNote(key: string | null, id: string | null): void
}

interface CurrentBox {
  pageId: string
  x: number
  y: number
}

export class SearchController {
  private readonly engine: SearchEngine
  private readonly notes: NoteEngine
  private readonly section: SearchSection
  private readonly items = new Map<string, TextItemLite[]>()
  // What each page shows now, so that an unchanged page is not drawn again.
  private readonly drawn = new Map<string, string>()
  private mode: SearchMode = loadSearchMode()
  private open = false
  private query = ""
  // The page that a tap in the file list asked for, until its match is current.
  private goal: string | null = null
  private seenCursor = 0
  private currentBox: CurrentBox | null = null
  // The last comment marks that the view got. WHY: the view builds its icons again for a change.
  private hitsSignature = ""
  private readonly rowCache = new Map<string, { matches: unknown; number: number; rows: SearchRow[] }>()

  constructor(private readonly options: SearchControllerOptions) {
    this.section = new SearchSection(
      {
        query: (text) => {
          this.query = text
          this.active.setQuery(text)
        },
        next: () => this.active.next(),
        previous: () => this.active.previous(),
        select: (row) => this.active.select(row.pageId, row.index),
        close: () => options.close(),
        mode: (mode) => this.setMode(mode),
      },
      this.mode,
    )
    options.panel.addSection("search", "Search", this.section.element)
    this.engine = new SearchEngine(
      {
        read: async (entry) => {
          const found = await options.pool.findOrOpen(entry.source)
          if (!found) return null
          const items = await found.pdf.textItems(found.index)
          const key = textKey(entry)
          if (key !== null) this.items.set(key, items)
          return items
        },
      },
      () => this.changed(),
    )
    this.notes = new NoteEngine({ items: (entry) => options.ink.items.list(entry.inkKey) }, () => this.changed())
    this.engine.setPages(options.column.entries())
    this.notes.setPages(options.column.entries())
  }

  // The engine that the switch picked.
  private get active(): SearchEngine | NoteEngine {
    return this.mode === "notes" ? this.notes : this.engine
  }

  destroy(): void {
    this.engine.destroy()
    this.section.destroy()
    this.items.clear()
    this.drawn.clear()
    this.rowCache.clear()
  }

  focus(): void {
    this.section.focus()
  }

  // The panel opens or closes. The marks follow it.
  setOpen(open: boolean): void {
    if (open === this.open) return
    this.open = open
    this.drawn.clear()
    this.refreshMarks()
  }

  pagesChanged(): void {
    this.engine.setPages(this.options.column.entries())
    this.notes.setPages(this.options.column.entries())
  }

  // The items of a page changed, from this device or from another one.
  // WHY: the count of the notes follows a text box or a comment while it is typed.
  inkChanged(pageId: string): void {
    if (this.mode === "notes") this.notes.refreshPage(pageId)
  }

  // The bytes of a PDF arrived: pages of a joined PDF can be read now.
  bytesArrived(): void {
    this.engine.retry()
  }

  // The switch changed. The engine that goes off drops its query, and the
  // engine that comes on takes the text of the field.
  private setMode(mode: SearchMode, save = true): void {
    if (mode === this.mode) return
    const off = this.active
    this.mode = mode
    if (save) saveSearchMode(mode)
    this.section.setMode(mode)
    off.setQuery("")
    this.drawn.clear()
    this.options.showNote(null, null)
    this.active.setQuery(this.query)
    // WHY: an empty query makes no change in the engine. The view still must follow the switch.
    this.changed()
  }

  // The file list opened this PDF at a line of the content search (unit 4.13, Q-A 2:18.2
  // line 3). Searches the word in the PDF text and makes the match on the page `goal` the
  // current one, as soon as the text of that page is read.
  // - WHY the PDF text and no save: the person tapped a line of PDF text. The switch keeps the
  //   choice that the person made for this device.
  // - WHY a goal: the engine reads the pages in a row. The first match of the PDF can sit on
  //   an earlier page. The view must stay on the page of the tapped line.
  show(query: string, goal: string | null): void {
    this.goal = goal
    this.setMode("pdf", false)
    this.query = query
    this.section.setQuery(query)
    this.engine.prefer(goal)
    this.engine.setQuery(query)
    this.settleGoal()
  }

  private settleGoal(): void {
    const goal = this.goal
    if (goal === null || this.mode !== "pdf") return
    if (this.engine.matchesOf(goal).length > 0) {
      this.goal = null
      this.engine.select(goal, 0)
    } else if (!this.engine.state().reading) {
      // The page has no match (the text changed). The view stays on this page.
      this.goal = null
    }
  }

  private state(): SearchState {
    return this.active.state()
  }

  private current(): CurrentMatch | null {
    return this.active.current
  }

  private changed(): void {
    const state = this.state()
    this.section.show(state)
    this.section.showRows(this.rows(), state.current)
    this.refreshMarks()
    this.pushNoteHits()
    const version = this.active.cursorVersion
    if (version !== this.seenCursor) {
      this.seenCursor = version
      // WHY: while the goal page waits for its text, the first match of another page must not scroll the view.
      if (this.goal === null) this.showCurrent()
    }
    this.settleGoal()
  }

  private rows(): SearchRow[] {
    const rows: SearchRow[] = []
    this.options.column.entries().forEach((entry, index) => {
      const matches = this.active.matchesOf(entry.id)
      if (!matches.length) return
      const key = `${this.mode}:${entry.id}`
      let cached = this.rowCache.get(key)
      if (!cached || cached.matches !== matches || cached.number !== index + 1) {
        const found = this.mode === "notes"
          ? noteSearchRows(entry.id, index + 1, new Map(this.options.ink.items.list(entry.inkKey).map((item) => [item.id, item.kind === "text" || item.kind === "note" ? item.text : ""])), this.notes.matchesOf(entry.id))
          : pdfSearchRows(entry.id, index + 1, this.items.get(textKey(entry) ?? "") ?? [], this.engine.matchesOf(entry.id))
        cached = { matches, number: index + 1, rows: found }
        this.rowCache.set(key, cached)
      }
      rows.push(...cached.rows)
    })
    return rows
  }

  // Scrolls to the current match when the panel is open. The card of a
  // comment opens on the way, with no focus, so the field keeps its cursor.
  private showCurrent(): void {
    if (!this.open) return
    const current = this.current()
    if (!current) {
      if (this.mode === "notes") this.options.showNote(null, null)
      return
    }
    const box = this.currentBox
    if (box && box.pageId === current.pageId) this.options.column.revealBox(box.pageId, box.x, box.y)
    else this.options.column.goTo(current.pageId)
    if (this.mode !== "notes") return
    const note = this.currentNote()
    const entry = note ? this.options.column.entries().find((page) => page.id === current.pageId) : undefined
    if (note && entry) this.options.showNote(entry.inkKey, note.itemId)
    else this.options.showNote(null, null)
  }

  // ---- Marks ----------------------------------------------------------------

  private currentNote(): NoteMatch | null {
    const current = this.current()
    if (this.mode !== "notes" || !current) return null
    const match = this.notes.matchesOf(current.pageId)[current.index]
    return match?.kind === "note" ? match : null
  }

  // Tells the view which comments match, and which one is current.
  private pushNoteHits(): void {
    const ids = new Set<string>()
    if (this.mode === "notes" && this.open) {
      for (const entry of this.options.column.entries()) for (const match of this.notes.matchesOf(entry.id)) if (match.kind === "note") ids.add(match.itemId)
    }
    const currentId = this.mode === "notes" && this.open ? (this.currentNote()?.itemId ?? null) : null
    const signature = `${[...ids].sort().join(",")}|${currentId ?? ""}`
    if (signature === this.hitsSignature) return
    this.hitsSignature = signature
    this.options.noteHits(ids, currentId)
  }

  private refreshMarks(): void {
    const column = this.options.column
    const current = this.current()
    this.currentBox = null
    for (const entry of column.entries()) {
      const surface = column.surfaceById(entry.id)
      if (!surface) continue
      const currentIndex = current && current.pageId === entry.id ? current.index : -1
      const shown = this.open ? this.boxesOf(entry) : { groups: [], reveal: [] }
      if (currentIndex >= 0) {
        const first = shown.reveal[currentIndex]
        if (first) this.currentBox = { pageId: entry.id, x: first.x, y: first.y }
      }
      const signature = `${this.mode}|${this.query}|${shown.groups.length}|${currentIndex}|${entry.rotation}|${entry.width}x${entry.height}|${this.mode === "notes" ? shown.groups.map((group) => group.map((r) => `${r.x.toFixed(1)},${r.y.toFixed(1)},${r.width.toFixed(1)}`).join(";")).join("/") : ""}`
      if (this.drawn.get(entry.id) === signature) continue
      this.drawn.set(entry.id, signature)
      surface.setMarks(shown.groups, currentIndex)
    }
  }

  // The marks of each match of a page, and the place to scroll to for each
  // match. Both are empty when the page has no match or the text is not here.
  private boxesOf(entry: PageEntry): { groups: MarkRect[][]; reveal: (MarkRect | undefined)[] } {
    if (this.mode === "notes") return this.noteBoxes(entry)
    const matches = this.engine.matchesOf(entry.id)
    const groups = matches.length === 0 ? [] : this.pdfBoxes(entry, matches)
    return { groups, reveal: groups.map((group) => group[0]) }
  }

  // The boxes of each match of a page. Empty when the text is not here.
  private pdfBoxes(entry: PageEntry, matches: ReturnType<SearchEngine["matchesOf"]>): MarkRect[][] {
    const key = textKey(entry)
    const items = key === null ? undefined : this.items.get(key)
    const found = this.options.pool.find(entry.source)
    const transform = found?.pdf.viewTransform(found.index, entry.rotation) ?? null
    if (!items || !transform) return []
    return matches.map((ranges) => matchRects(items, ranges, transform, measureText))
  }

  // A text box shows the matched letters. A comment shows no box here: the
  // view marks its icon, because the icon keeps one size at every zoom.
  private noteBoxes(entry: PageEntry): { groups: MarkRect[][]; reveal: (MarkRect | undefined)[] } {
    const matches = this.notes.matchesOf(entry.id)
    if (matches.length === 0) return { groups: [], reveal: [] }
    const items = new Map(this.options.ink.items.list(entry.inkKey).map((item) => [item.id, item]))
    const reveal: (MarkRect | undefined)[] = []
    const groups = matches.map((match) => {
      const item = items.get(match.itemId)
      const rects = item ? noteMatchRects(item, match).map((rect) => shownMarkRect(entry.rotation, entry, rect)) : []
      reveal.push(rects[0])
      return match.kind === "note" ? [] : rects
    })
    return { groups, reveal }
  }
}
