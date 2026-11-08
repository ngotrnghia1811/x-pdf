import type { PageEntry } from "../pages/page-model"
import { matchRects, type MarkRect } from "../search/mark-rects"
import type { TextItemLite } from "../search/page-text"
import { SearchEngine, textKey } from "../search/search-engine"
import { measureText } from "../search/text-measure"
import type { PageColumn } from "./page-column"
import type { PdfPool } from "./pdf-pool"
import { SearchSection } from "./search-section"
import type { ToolPanel } from "./tool-panel"

// Search inside the open PDF: it joins the engine (search/search-engine.ts),
// the Search section of the tool panel, and the marks on the pages.
//
// - The marks show only while the tool panel is open.
// - WHY a cache of the text items: the marks need the boxes of the items.
//   The cache lives in memory for the open PDF only and goes with the view.

export interface SearchControllerOptions {
  pool: PdfPool
  column: PageColumn
  panel: ToolPanel
  // Esc in the field.
  close(): void
}

interface CurrentBox {
  pageId: string
  x: number
  y: number
}

export class SearchController {
  private readonly engine: SearchEngine
  private readonly section: SearchSection
  private readonly items = new Map<string, TextItemLite[]>()
  // What each page shows now, so that an unchanged page is not drawn again.
  private readonly drawn = new Map<string, string>()
  private open = false
  private query = ""
  private seenCursor = 0
  private currentBox: CurrentBox | null = null

  constructor(private readonly options: SearchControllerOptions) {
    this.section = new SearchSection({
      query: (text) => {
        this.query = text
        this.engine.setQuery(text)
      },
      next: () => this.engine.next(),
      previous: () => this.engine.previous(),
      close: () => options.close(),
    })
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
    this.engine.setPages(options.column.entries())
  }

  destroy(): void {
    this.engine.destroy()
    this.items.clear()
    this.drawn.clear()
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
  }

  // The bytes of a PDF arrived: pages of a joined PDF can be read now.
  bytesArrived(): void {
    this.engine.retry()
  }

  private changed(): void {
    this.section.show(this.engine.state())
    this.refreshMarks()
    if (this.engine.cursorVersion !== this.seenCursor) {
      this.seenCursor = this.engine.cursorVersion
      this.showCurrent()
    }
  }

  // Scrolls to the current match when the panel is open.
  private showCurrent(): void {
    if (!this.open) return
    const current = this.engine.current
    if (!current) return
    const box = this.currentBox
    if (box && box.pageId === current.pageId) this.options.column.revealBox(box.pageId, box.x, box.y)
    else this.options.column.goTo(current.pageId)
  }

  // ---- Marks ----------------------------------------------------------------

  private refreshMarks(): void {
    const column = this.options.column
    const current = this.engine.current
    this.currentBox = null
    for (const entry of column.entries()) {
      const surface = column.surfaceById(entry.id)
      if (!surface) continue
      const matches = this.open ? this.engine.matchesOf(entry.id) : []
      const currentIndex = current && current.pageId === entry.id ? current.index : -1
      const signature = `${this.query}|${matches.length}|${currentIndex}|${entry.rotation}|${entry.width}x${entry.height}`
      const groups = matches.length === 0 ? [] : this.boxes(entry, matches)
      if (currentIndex >= 0) {
        const first = groups[currentIndex]?.[0]
        if (first) this.currentBox = { pageId: entry.id, x: first.x, y: first.y }
      }
      if (this.drawn.get(entry.id) === signature) continue
      this.drawn.set(entry.id, signature)
      surface.setMarks(groups, currentIndex)
    }
  }

  // The boxes of each match of a page. Empty when the text is not here.
  private boxes(entry: PageEntry, matches: ReturnType<SearchEngine["matchesOf"]>): MarkRect[][] {
    const key = textKey(entry)
    const items = key === null ? undefined : this.items.get(key)
    const found = this.options.pool.find(entry.source)
    const transform = found?.pdf.viewTransform(found.index, entry.rotation) ?? null
    if (!items || !transform) return []
    return matches.map((ranges) => matchRects(items, ranges, transform, measureText))
  }
}
