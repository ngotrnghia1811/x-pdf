import type { InkDoc } from "../ink/ink-doc"
import type { OutlineItem } from "../pages/outline-map"
import type { PageList } from "../pages/page-list"
import { BookmarksTab } from "./bookmarks-tab"
import { ContentsTab } from "./contents-tab"
import type { PageActions } from "./page-actions"
import { PagesTab } from "./pages-tab"
import type { PdfPool } from "./pdf-pool"

// The side panel at the left of the PDF view (Q-A 10.3): the tabs Pages,
// Contents and Bookmarks.
//
// WHY lazy: a closed panel holds no pictures and no outline. The tabs build
// when the panel opens the first time.

export type SideTab = "pages" | "contents" | "bookmarks"

const TABS: { id: SideTab; label: string }[] = [
  { id: "pages", label: "Pages" },
  { id: "contents", label: "Contents" },
  { id: "bookmarks", label: "Bookmarks" },
]

export interface SidePanelHost {
  pageList: PageList
  ink: InkDoc
  pool: PdfPool
  actions: PageActions
  loadOutline(): Promise<OutlineItem[]>
  // A tap on a page or an entry: the view goes there.
  pick(id: string): void
  locked(): boolean
}

export class SidePanel {
  readonly element: HTMLElement
  private readonly body: HTMLElement
  private readonly tabButtons = new Map<SideTab, HTMLButtonElement>()
  private pages: PagesTab | null = null
  private contents: ContentsTab | null = null
  private bookmarks: BookmarksTab | null = null
  private active: SideTab = "pages"
  private open = false
  private currentId: string | null = null

  constructor(private readonly host: SidePanelHost) {
    this.element = document.createElement("aside")
    this.element.className = "side-panel"
    this.element.setAttribute("aria-label", "Side panel")
    this.element.hidden = true
    const tabs = document.createElement("div")
    tabs.className = "tab-bar"
    tabs.setAttribute("role", "tablist")
    for (const tab of TABS) {
      const button = document.createElement("button")
      button.type = "button"
      button.className = "tab-button"
      button.setAttribute("role", "tab")
      button.dataset["tab"] = tab.id
      button.textContent = tab.label
      button.addEventListener("click", () => this.select(tab.id))
      this.tabButtons.set(tab.id, button)
      tabs.append(button)
    }
    this.body = document.createElement("div")
    this.body.className = "tab-area"
    this.element.append(tabs, this.body)
  }

  setOpen(open: boolean): void {
    this.open = open
    this.element.hidden = !open
    if (open) this.select(this.active)
    // WHY: a closed panel leaves select mode (Q-A 13.4 line 6).
    else this.pages?.setSelecting(false)
  }

  private select(tab: SideTab): void {
    this.active = tab
    for (const [id, button] of this.tabButtons) button.setAttribute("aria-selected", String(id === tab))
    const body = this.build(tab)
    if (this.body.firstElementChild !== body) this.body.replaceChildren(body)
    if (tab === "pages") {
      this.pages?.refresh()
      this.pages?.revealCurrent()
    }
    if (tab === "contents") this.contents?.show()
    if (tab === "bookmarks") this.bookmarks?.refresh()
  }

  private build(tab: SideTab): HTMLElement {
    const host = this.host
    if (tab === "pages") {
      if (!this.pages) {
        this.pages = new PagesTab({ pageList: host.pageList, ink: host.ink, pool: host.pool, actions: host.actions, pick: host.pick, locked: host.locked })
        this.pages.setCurrent(this.currentId)
      }
      return this.pages.element
    }
    if (tab === "contents") {
      this.contents ??= new ContentsTab({ pageList: host.pageList, loadOutline: host.loadOutline, pick: host.pick })
      return this.contents.element
    }
    this.bookmarks ??= new BookmarksTab({ pageList: host.pageList, ink: host.ink, pool: host.pool, pick: host.pick })
    return this.bookmarks.element
  }

  // The page list changed.
  pagesChanged(): void {
    if (!this.open) return
    if (this.active === "pages") this.pages?.refresh()
    if (this.active === "contents") this.contents?.refresh()
    if (this.active === "bookmarks") this.bookmarks?.refresh()
  }

  // The page at the reading line changed.
  setCurrent(id: string | null): void {
    this.currentId = id
    this.pages?.setCurrent(id)
    if (this.open && this.active === "pages") this.pages?.revealCurrent()
  }

  setLocked(): void {
    this.pages?.setLocked()
  }

  bytesArrived(): void {
    this.pages?.retryMissing()
    this.bookmarks?.retryMissing()
  }

  destroy(): void {
    this.pages?.destroy()
    this.bookmarks?.destroy()
  }
}
