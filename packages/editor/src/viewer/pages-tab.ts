import { icon } from "../app/icons"
import type { InkDoc } from "../ink/ink-doc"
import { showMenu } from "../list/popup-menu"
import type { PageList } from "../pages/page-list"
import type { PageEntry } from "../pages/page-model"
import type { PageActions } from "./page-actions"
import { attachPageDrag } from "./page-drag"
import { ThumbSet, type Thumb } from "./page-thumbs"
import type { PdfPool } from "./pdf-pool"

// The tab "Pages" of the side panel (Q-A 10.3 line 2): a picture of each page
// with its number. A tap goes to the page. The current page has a frame.
// Each picture has a "..." button with the page menu. A "+" button at the end
// adds a page of the kind of the PDF (blank, or the kind of a notebook). A
// hold and a drag moves a page.

export interface PagesTabHost {
  pageList: PageList
  ink: InkDoc
  pool: PdfPool
  actions: PageActions
  // A tap on a page: the view goes there.
  pick(id: string): void
  locked(): boolean
}

interface Item {
  el: HTMLElement
  thumb: Thumb
  number: HTMLElement
  mark: HTMLElement
}

export class PagesTab {
  readonly element: HTMLElement
  private readonly list: HTMLElement
  private readonly thumbs: ThumbSet
  private readonly items = new Map<string, Item>()
  private readonly addButton: HTMLButtonElement
  private currentId: string | null = null
  private readonly stopDrag: () => void

  constructor(private readonly host: PagesTabHost) {
    this.element = document.createElement("div")
    this.element.className = "tab-body pages-tab"
    this.element.dataset["tab"] = "pages"
    this.list = document.createElement("div")
    this.list.className = "thumb-list"
    this.addButton = document.createElement("button")
    this.addButton.type = "button"
    this.addButton.className = "thumb-add"
    this.addButton.dataset["action"] = "add-page"
    const addText = `Add a ${host.actions.endKind} page at the end`
    this.addButton.title = addText
    this.addButton.setAttribute("aria-label", addText)
    this.addButton.append(icon("plus"))
    this.addButton.addEventListener("click", () => host.actions.addAtEnd())
    this.element.append(this.list)
    this.thumbs = new ThumbSet(host.pool, host.ink, this.element)
    this.stopDrag = attachPageDrag({
      list: this.list,
      scrollBox: this.element,
      canMove: () => !host.locked(),
      onMove: (id, slot) => host.actions.move(id, slot),
      onMenu: (id, anchor) => showMenu(anchor, host.actions.menu(id)),
    })
    this.list.addEventListener("click", (event) => {
      const target = event.target as Element
      const item = target.closest<HTMLElement>("[data-page-id]")
      if (!item) return
      const id = item.dataset["pageId"] as string
      const more = target.closest("button.thumb-more")
      if (more) {
        showMenu(more as HTMLElement, host.actions.menu(id))
        return
      }
      host.pick(id)
    })
    this.refresh()
  }

  destroy(): void {
    this.stopDrag()
    this.thumbs.destroy()
  }

  retryMissing(): void {
    this.thumbs.retryMissing()
  }

  setLocked(): void {
    this.addButton.hidden = this.host.locked()
  }

  // The page list changed: make the items follow it.
  refresh(): void {
    const entries = this.host.pageList.entries()
    const seen = new Set<string>()
    entries.forEach((entry, index) => {
      seen.add(entry.id)
      let item = this.items.get(entry.id)
      if (!item) {
        item = this.makeItem(entry)
        this.items.set(entry.id, item)
      } else {
        item.thumb.setEntry(entry)
      }
      item.number.textContent = String(index + 1)
      item.mark.hidden = !entry.bookmarked
      item.el.dataset["bookmarked"] = String(entry.bookmarked)
      // Moves the item only when it is not at its place.
      if (this.list.children[index] !== item.el) this.list.insertBefore(item.el, this.list.children[index] ?? null)
    })
    for (const [id, item] of this.items) {
      if (seen.has(id)) continue
      this.thumbs.remove(item.thumb)
      item.el.remove()
      this.items.delete(id)
    }
    this.list.append(this.addButton)
    this.setLocked()
    this.paintCurrent()
  }

  private makeItem(entry: PageEntry): Item {
    const el = document.createElement("div")
    el.className = "thumb-item"
    el.dataset["pageId"] = entry.id
    const slot = document.createElement("div")
    slot.className = "thumb-slot"
    const thumb = this.thumbs.create(entry)
    slot.append(thumb.el)
    const number = document.createElement("span")
    number.className = "thumb-number"
    const mark = document.createElement("span")
    mark.className = "thumb-mark"
    mark.append(icon("bookmarked"))
    const more = document.createElement("button")
    more.type = "button"
    more.className = "thumb-more"
    more.dataset["action"] = "page-menu"
    more.title = "Page menu"
    more.setAttribute("aria-label", "Page menu")
    more.append(icon("more"))
    el.append(slot, number, mark, more)
    return { el, thumb, number, mark }
  }

  setCurrent(id: string | null): void {
    this.currentId = id
    this.paintCurrent()
  }

  private paintCurrent(): void {
    for (const [id, item] of this.items) item.el.dataset["current"] = String(id === this.currentId)
  }

  // Scrolls the tab so that the current page picture shows.
  revealCurrent(): void {
    const item = this.currentId ? this.items.get(this.currentId) : null
    item?.el.scrollIntoView({ block: "nearest" })
  }
}
