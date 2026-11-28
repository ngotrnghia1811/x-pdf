import { icon } from "../app/icons"
import type { InkDoc } from "../ink/ink-doc"
import { showMenu } from "../list/popup-menu"
import type { PageList } from "../pages/page-list"
import type { PageEntry } from "../pages/page-model"
import { PageSelection } from "../pages/page-selection"
import type { PageActions } from "./page-actions"
import { attachPageDrag } from "./page-drag"
import { ThumbSet, type Thumb } from "./page-thumbs"
import type { PdfPool } from "./pdf-pool"

// The tab "Pages" of the side panel (Q-A 10.3 line 2): a picture of each page
// with its number. A tap goes to the page. The current page has a frame.
// Each picture has a "..." button with the page menu. A "+" button at the end
// adds a page of the kind of the PDF (blank, or the kind of a notebook). A
// hold and a drag moves a page. The "Select" button at the top starts select
// mode: a tap marks a picture, and the bar copies or deletes the marked pages.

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

function headButton(label: string, action: string, run: () => void): HTMLButtonElement {
  const el = document.createElement("button")
  el.type = "button"
  el.className = "bar-button"
  el.dataset["action"] = action
  el.textContent = label
  el.addEventListener("click", run)
  return el
}

export class PagesTab {
  readonly element: HTMLElement
  private readonly list: HTMLElement
  private readonly thumbs: ThumbSet
  private readonly items = new Map<string, Item>()
  private readonly addButton: HTMLButtonElement
  private currentId: string | null = null
  private readonly stopDrag: () => void
  // Select mode (Q-A 13.4 line 6).
  private readonly selection = new PageSelection()
  private selecting = false
  private readonly selectButton: HTMLButtonElement
  private readonly selectBar: HTMLElement
  private readonly selectCount: HTMLElement
  private readonly copyButton: HTMLButtonElement
  private readonly deleteButton: HTMLButtonElement

  constructor(private readonly host: PagesTabHost) {
    this.element = document.createElement("div")
    this.element.className = "tab-body pages-tab"
    this.element.dataset["tab"] = "pages"
    this.element.dataset["selecting"] = "false"
    this.selectButton = headButton("Select", "select-pages", () => this.setSelecting(true))
    this.selectCount = document.createElement("span")
    this.selectCount.className = "select-count"
    this.selectCount.setAttribute("role", "status")
    this.copyButton = headButton("Copy", "select-copy", () => this.copyMarked())
    this.deleteButton = headButton("Delete", "select-delete", () => void this.deleteMarked())
    this.deleteButton.classList.add("danger")
    const done = headButton("Done", "select-done", () => this.setSelecting(false))
    const buttons = document.createElement("div")
    buttons.className = "select-buttons"
    buttons.append(this.copyButton, this.deleteButton, done)
    this.selectBar = document.createElement("div")
    this.selectBar.className = "select-bar"
    this.selectBar.hidden = true
    this.selectBar.append(this.selectCount, buttons)
    const head = document.createElement("div")
    head.className = "pages-head"
    head.append(this.selectButton, this.selectBar)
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
    this.element.append(head, this.list)
    this.thumbs = new ThumbSet(host.pool, host.ink, this.element)
    this.stopDrag = attachPageDrag({
      list: this.list,
      scrollBox: this.element,
      // WHY off in select mode: a hold and a drag must not move a page while
      // the user marks pages.
      canMove: () => !host.locked() && !host.actions.fixed && !this.selecting,
      onMove: (id, slot) => host.actions.move(id, slot),
      onMenu: (id, anchor) => {
        if (!this.selecting && !host.actions.fixed) showMenu(anchor, host.actions.menu(id))
      },
    })
    this.list.addEventListener("click", (event) => {
      const target = event.target as Element
      const item = target.closest<HTMLElement>("[data-page-id]")
      if (!item) return
      const id = item.dataset["pageId"] as string
      if (this.selecting) {
        this.selection.toggle(id)
        this.paintSelection()
        return
      }
      const more = target.closest("button.thumb-more")
      if (more) {
        showMenu(more as HTMLElement, host.actions.menu(id))
        return
      }
      host.pick(id)
    })
    this.refresh()
  }

  // ---- Select mode ------------------------------------------------------

  // Done, Lock, a closed panel and a new file all leave the mode.
  setSelecting(selecting: boolean): void {
    if (selecting && (this.host.locked() || this.host.actions.fixed)) return
    this.selecting = selecting
    this.selection.clear()
    this.paintSelection()
  }

  private paintSelection(): void {
    const marked = this.selection.size
    this.element.dataset["selecting"] = String(this.selecting)
    this.selectButton.hidden = this.selecting || this.host.locked() || this.host.actions.fixed
    this.selectBar.hidden = !this.selecting
    this.selectCount.textContent = `${marked} selected`
    this.copyButton.disabled = marked === 0
    this.deleteButton.disabled = marked === 0
    for (const [id, item] of this.items) item.el.dataset["marked"] = String(this.selection.has(id))
  }

  private copyMarked(): void {
    const ids = this.selection.inOrder(this.host.pageList.entries())
    const last = ids[ids.length - 1]
    if (last === undefined) return
    this.host.actions.copy(ids, last, "after")
    this.selection.clear()
    this.paintSelection()
  }

  private async deleteMarked(): Promise<void> {
    const ids = this.selection.inOrder(this.host.pageList.entries())
    if (await this.host.actions.removeMany(ids)) {
      this.selection.clear()
      this.paintSelection()
    }
  }

  destroy(): void {
    this.stopDrag()
    this.thumbs.destroy()
  }

  retryMissing(): void {
    this.thumbs.retryMissing()
  }

  setLocked(): void {
    // WHY: Lock and a figure (unit 4.14) both stop the page tools.
    const locked = this.host.locked() || this.host.actions.fixed
    this.addButton.hidden = locked
    if (locked && this.selecting) this.setSelecting(false)
    this.selectButton.hidden = locked || this.selecting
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
    this.selection.prune(entries)
    this.paintSelection()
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
    more.hidden = this.host.actions.fixed
    // The check mark of select mode. The CSS shows it on a marked picture.
    const check = document.createElement("span")
    check.className = "thumb-check"
    check.append(icon("check"))
    el.append(slot, number, mark, more, check)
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
