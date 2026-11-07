import { icon } from "../app/icons"
import { mapOutline, type ContentsNode, type OutlineItem } from "../pages/outline-map"
import type { PageList } from "../pages/page-list"

// The tab "Contents" of the side panel (Q-A 10.3 line 3): the table of
// contents that the PDF itself holds. A tap goes to the page. Nested entries
// fold open and closed. The user cannot add own entries.
//
// The PDF holds its own page numbers. An entry goes to the page by its id, so
// it still works after a move. An entry for a deleted page shows grey and does
// nothing.

export interface ContentsTabHost {
  pageList: PageList
  // The outline of the own PDF with PDF page numbers.
  loadOutline(): Promise<OutlineItem[]>
  pick(id: string): void
}

export class ContentsTab {
  readonly element: HTMLElement
  private outline: OutlineItem[] | null = null
  private loading = false
  private failed = false
  // The entries that are open, by their path ("0.2.1").
  private readonly open = new Set<string>()

  constructor(private readonly host: ContentsTabHost) {
    this.element = document.createElement("div")
    this.element.className = "tab-body contents-tab"
    this.element.dataset["tab"] = "contents"
  }

  // The tab is shown now: read the outline the first time.
  show(): void {
    if (this.outline === null && !this.loading) {
      this.loading = true
      this.host
        .loadOutline()
        .then((outline) => {
          this.outline = outline
        })
        .catch(() => {
          this.failed = true
          this.outline = []
        })
        .finally(() => {
          this.loading = false
          this.render()
        })
    }
    this.render()
  }

  // The page list changed: an entry can lose or get its page.
  refresh(): void {
    if (this.outline !== null) this.render()
  }

  private message(text: string): void {
    const p = document.createElement("p")
    p.className = "tab-message"
    p.textContent = text
    this.element.replaceChildren(p)
  }

  private render(): void {
    if (this.outline === null) {
      this.message("Reading the table of contents…")
      return
    }
    if (this.outline.length === 0) {
      this.message(this.failed ? "The table of contents did not load." : "This PDF has no table of contents.")
      return
    }
    const nodes = mapOutline(this.outline, this.host.pageList.entries())
    const list = document.createElement("ul")
    list.className = "contents-list"
    this.fill(list, nodes, "")
    this.element.replaceChildren(list)
  }

  private fill(list: HTMLElement, nodes: readonly ContentsNode[], path: string): void {
    nodes.forEach((node, index) => {
      const key = path === "" ? String(index) : `${path}.${index}`
      const item = document.createElement("li")
      const row = document.createElement("div")
      row.className = "contents-row"
      if (node.deleted) row.classList.add("deleted")
      if (node.target === null) row.classList.add("no-page")
      if (node.children.length > 0) {
        const fold = document.createElement("button")
        fold.type = "button"
        fold.className = "contents-fold"
        fold.dataset["action"] = "fold"
        const isOpen = this.open.has(key)
        fold.setAttribute("aria-expanded", String(isOpen))
        fold.setAttribute("aria-label", isOpen ? "Fold" : "Unfold")
        fold.append(icon(isOpen ? "down" : "right"))
        fold.addEventListener("click", () => {
          if (this.open.has(key)) this.open.delete(key)
          else this.open.add(key)
          this.render()
        })
        row.append(fold)
      } else {
        const gap = document.createElement("span")
        gap.className = "contents-gap"
        row.append(gap)
      }
      const title = document.createElement("button")
      title.type = "button"
      title.className = "contents-title"
      title.dataset["action"] = "contents-go"
      title.textContent = node.title === "" ? "(no title)" : node.title
      if (node.target === null) {
        title.disabled = true
        title.title = node.deleted ? "This page is deleted" : "This entry has no page"
      } else {
        const id = node.target
        title.addEventListener("click", () => this.host.pick(id))
      }
      const place = document.createElement("span")
      place.className = "contents-page"
      place.textContent = node.position === null ? "" : String(node.position)
      row.append(title, place)
      item.append(row)
      if (node.children.length > 0 && this.open.has(key)) {
        const sub = document.createElement("ul")
        sub.className = "contents-list"
        this.fill(sub, node.children, key)
        item.append(sub)
      }
      list.append(item)
    })
  }
}
