import type { InkDoc } from "../ink/ink-doc"
import type { PageList } from "../pages/page-list"
import type { PageEntry } from "../pages/page-model"
import { ThumbSet, type Thumb } from "./page-thumbs"
import type { PdfPool } from "./pdf-pool"

// The tab "Bookmarks" of the side panel (Q-A 10.3 line 4): the marked pages
// with their pictures. A tap goes to the page. The toolbar button and the page
// menu mark and unmark a page. The marks sync with the ink of the PDF.

export interface BookmarksTabHost {
  pageList: PageList
  ink: InkDoc
  pool: PdfPool
  pick(id: string): void
}

interface Row {
  el: HTMLElement
  thumb: Thumb
  label: HTMLElement
}

export class BookmarksTab {
  readonly element: HTMLElement
  private readonly list: HTMLElement
  private readonly empty: HTMLElement
  private readonly thumbs: ThumbSet
  private readonly rows = new Map<string, Row>()

  constructor(private readonly host: BookmarksTabHost) {
    this.element = document.createElement("div")
    this.element.className = "tab-body bookmarks-tab"
    this.element.dataset["tab"] = "bookmarks"
    this.list = document.createElement("div")
    this.list.className = "thumb-list"
    this.empty = document.createElement("p")
    this.empty.className = "tab-message"
    this.empty.textContent = "No bookmarks. Tap the ribbon in the toolbar to mark a page."
    this.element.append(this.empty, this.list)
    this.thumbs = new ThumbSet(host.pool, host.ink, this.element)
    this.list.addEventListener("click", (event) => {
      const row = (event.target as Element).closest<HTMLElement>("[data-page-id]")
      if (row) host.pick(row.dataset["pageId"] as string)
    })
    this.refresh()
  }

  destroy(): void {
    this.thumbs.destroy()
  }

  retryMissing(): void {
    this.thumbs.retryMissing()
  }

  refresh(): void {
    const all = this.host.pageList.entries()
    const marked = all.filter((entry) => entry.bookmarked)
    const seen = new Set<string>()
    marked.forEach((entry, index) => {
      seen.add(entry.id)
      let row = this.rows.get(entry.id)
      if (!row) {
        row = this.makeRow(entry)
        this.rows.set(entry.id, row)
      } else {
        row.thumb.setEntry(entry)
      }
      row.label.textContent = `Page ${all.indexOf(entry) + 1}`
      if (this.list.children[index] !== row.el) this.list.insertBefore(row.el, this.list.children[index] ?? null)
    })
    for (const [id, row] of this.rows) {
      if (seen.has(id)) continue
      this.thumbs.remove(row.thumb)
      row.el.remove()
      this.rows.delete(id)
    }
    this.empty.hidden = marked.length > 0
  }

  private makeRow(entry: PageEntry): Row {
    const el = document.createElement("div")
    el.className = "thumb-item bookmark-item"
    el.dataset["pageId"] = entry.id
    const slot = document.createElement("div")
    slot.className = "thumb-slot"
    const thumb = this.thumbs.create(entry)
    slot.append(thumb.el)
    const label = document.createElement("span")
    label.className = "thumb-number"
    el.append(slot, label)
    return { el, thumb, label }
  }
}
