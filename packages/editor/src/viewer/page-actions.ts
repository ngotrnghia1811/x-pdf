import { askYes } from "../list/ask-dialog"
import type { MenuChoice, MenuItem } from "../list/popup-menu"
import type { PageList, Placement } from "../pages/page-list"
import type { TemplateKind } from "../pages/page-model"
import { pickPdf, type JoinCandidate } from "./join-picker"
import type { PdfPool } from "./pdf-pool"

// The page tools (Q-A 10.2): add a blank, lined or grid page, add the pages of
// another PDF, rotate, bookmark and delete. Reorder is in page-drag.ts.
//
// Every tool changes the page list with the origin of local ink, so Undo
// undoes it on this device. The PDF file and its bytes never change. Added,
// moved, rotated and deleted pages reach a PDF file only with Export (step 2).

export interface PageActionDeps {
  pageList: PageList
  pool: PdfPool
  // True when Lock is on.
  locked(): boolean
  // Scrolls the view to a page.
  goTo(id: string): void
  // A local change: the library keeps the time of the change.
  changed(): void
  message(text: string): void
  // The other PDFs of the library that can join.
  candidates(): JoinCandidate[]
  // Writes the SHA-256 of a joined PDF into the file entry. WHY first: every
  // device then keeps the bytes before the first joined page exists.
  keepSource(sha256: string): void
  // The kind of page that the "+" at the end adds. WHY: the pages of a
  // notebook keep the look of the notebook (unit 2.1).
  endKind: TemplateKind
  // True for a figure (unit 4.14, Q-A 2:16.3 line 1): one page at the size of its PNG. WHY: the
  // copy "<name> (ink).png" has the pixel size of the PNG, so the page list must not change.
  fixed: boolean
}

export class PageActions {
  constructor(private readonly deps: PageActionDeps) {}

  get endKind(): TemplateKind {
    return this.deps.endKind
  }

  // True when the page tools are off for this document. The bookmark stays.
  get fixed(): boolean {
    return this.deps.fixed
  }

  // Lock or a fixed page list: no tool changes the page list.
  private off(): boolean {
    return this.deps.locked() || this.deps.fixed
  }

  addAtEnd(): void {
    this.addTemplate(null, this.deps.endKind)
  }

  // WHY queueMicrotask: the view follows the page list in a microtask. It
  // must have the new page before it scrolls there.
  private show(id: string | undefined): void {
    if (id !== undefined) queueMicrotask(() => this.deps.goTo(id))
  }

  addTemplate(refId: string | null, template: TemplateKind, placement: Placement = "after"): void {
    if (this.off()) return
    const id = this.deps.pageList.addTemplate(refId, template, placement)
    this.deps.changed()
    this.show(id)
  }

  // Copies pages with their ink, in one step (Q-A 13.4 lines 6 and 7).
  copy(ids: readonly string[], refId: string, placement: Placement = "after"): string[] {
    if (this.off()) return []
    const copies = this.deps.pageList.copyPages(ids, refId, placement)
    if (copies.length > 0) this.deps.changed()
    this.show(copies[0])
    return copies
  }

  async join(refId: string | null, placement: Placement = "after"): Promise<void> {
    if (this.off()) return
    const choice = await pickPdf(this.deps.candidates())
    if (!choice) return
    const pdf = await this.deps.pool.ensure(choice.sha256).catch(() => null)
    if (!pdf) {
      this.deps.message(`"${choice.name}" is not on this device yet.`)
      return
    }
    this.deps.keepSource(choice.sha256)
    const pages = pdf.sizes.map((size, index) => ({ n: index + 1, width: size.width, height: size.height }))
    const ids = this.deps.pageList.addJoined(refId, choice.sha256, pages, placement)
    this.deps.changed()
    this.show(ids[0])
  }

  rotate(id: string, quarterTurns: number): void {
    if (this.off()) return
    this.deps.pageList.rotate(id, quarterTurns)
    this.deps.changed()
  }

  toggleBookmark(id: string): void {
    this.deps.pageList.toggleBookmark(id)
    this.deps.changed()
  }

  move(id: string, slot: number): void {
    if (this.off()) return
    if (this.deps.pageList.move(id, slot)) this.deps.changed()
  }

  async remove(id: string): Promise<void> {
    if (this.off()) return
    const entries = this.deps.pageList.entries()
    const position = entries.findIndex((entry) => entry.id === id) + 1
    if (position === 0) return
    if (entries.length <= 1) {
      this.deps.message("The last page stays.")
      return
    }
    if (!(await askYes(`Delete page ${position}?`, "Delete"))) return
    if (this.deps.pageList.remove(id)) this.deps.changed()
  }

  // Deletes the marked pages after one question, in one undo step. A PDF keeps
  // at least one page. Returns true when the pages went.
  async removeMany(ids: readonly string[]): Promise<boolean> {
    if (this.off()) return false
    const entries = this.deps.pageList.entries()
    const count = entries.filter((entry) => ids.includes(entry.id)).length
    if (count === 0) return false
    if (count >= entries.length) {
      this.deps.message("A PDF keeps at least one page.")
      return false
    }
    if (!(await askYes(`Delete ${count} ${count === 1 ? "page" : "pages"}?`, "Delete"))) return false
    if (!this.deps.pageList.removeMany(ids)) return false
    this.deps.changed()
    return true
  }

  // The menu of a page: "Add page", "Rotate", the bookmark and Delete. The two
  // folds hold the rest (Q-A 13.4 line 7). With Lock on, only the bookmark stays.
  menu(id: string): MenuItem[] {
    const entry = this.deps.pageList.entry(id)
    if (!entry) return []
    const bookmark: MenuItem = { label: entry.bookmarked ? "Remove bookmark" : "Bookmark", item: "bookmark", run: () => this.toggleBookmark(id) }
    if (this.deps.fixed) return []
    if (this.deps.locked()) return [bookmark]
    // WHY a new choice for each menu: After is the default each time.
    let placement: Placement = "after"
    const choice: MenuChoice = {
      options: [
        { label: "After", value: "after" },
        { label: "Before", value: "before" },
      ],
      value: placement,
      set: (value) => (placement = value === "before" ? "before" : "after"),
    }
    const add: MenuItem[] = [
      { label: "Blank", item: "add-blank", run: () => this.addTemplate(id, "blank", placement) },
      { label: "Lined", item: "add-lined", run: () => this.addTemplate(id, "lined", placement) },
      { label: "Grid", item: "add-grid", run: () => this.addTemplate(id, "grid", placement) },
      { label: "Copy of this page", item: "add-copy", run: () => this.copy([id], id, placement) },
      { label: "From another PDF", item: "join", run: () => void this.join(id, placement) },
    ]
    const rotate: MenuItem[] = [
      { label: "Left", item: "rotate-left", run: () => this.rotate(id, -1) },
      { label: "Right", item: "rotate-right", run: () => this.rotate(id, 1) },
    ]
    return [
      { label: "Add page", item: "add-page", fold: { items: add, choice } },
      { label: "Rotate", item: "rotate", fold: { items: rotate } },
      bookmark,
      { label: "Delete page", item: "delete", danger: true, run: () => void this.remove(id) },
    ]
  }
}
