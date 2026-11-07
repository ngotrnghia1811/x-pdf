import { askYes } from "../list/ask-dialog"
import type { MenuItem } from "../list/popup-menu"
import type { PageList } from "../pages/page-list"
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
}

const TEMPLATE_NAMES: Record<TemplateKind, string> = { blank: "blank", lined: "lined", grid: "grid" }

export class PageActions {
  constructor(private readonly deps: PageActionDeps) {}

  get endKind(): TemplateKind {
    return this.deps.endKind
  }

  addAtEnd(): void {
    this.addTemplate(null, this.deps.endKind)
  }

  // WHY queueMicrotask: the view follows the page list in a microtask. It
  // must have the new page before it scrolls there.
  private show(id: string | undefined): void {
    if (id !== undefined) queueMicrotask(() => this.deps.goTo(id))
  }

  addTemplate(afterId: string | null, template: TemplateKind): void {
    if (this.deps.locked()) return
    const id = this.deps.pageList.addTemplate(afterId, template)
    this.deps.changed()
    this.show(id)
  }

  async join(afterId: string | null): Promise<void> {
    if (this.deps.locked()) return
    const choice = await pickPdf(this.deps.candidates())
    if (!choice) return
    const pdf = await this.deps.pool.ensure(choice.sha256).catch(() => null)
    if (!pdf) {
      this.deps.message(`"${choice.name}" is not on this device yet.`)
      return
    }
    this.deps.keepSource(choice.sha256)
    const pages = pdf.sizes.map((size, index) => ({ n: index + 1, width: size.width, height: size.height }))
    const ids = this.deps.pageList.addJoined(afterId, choice.sha256, pages)
    this.deps.changed()
    this.show(ids[0])
  }

  rotate(id: string, quarterTurns: number): void {
    if (this.deps.locked()) return
    this.deps.pageList.rotate(id, quarterTurns)
    this.deps.changed()
  }

  toggleBookmark(id: string): void {
    this.deps.pageList.toggleBookmark(id)
    this.deps.changed()
  }

  move(id: string, slot: number): void {
    if (this.deps.locked()) return
    if (this.deps.pageList.move(id, slot)) this.deps.changed()
  }

  async remove(id: string): Promise<void> {
    if (this.deps.locked()) return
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

  // The menu of a page. With Lock on, only the bookmark stays.
  menu(id: string): MenuItem[] {
    const entry = this.deps.pageList.entry(id)
    if (!entry) return []
    const bookmark: MenuItem = { label: entry.bookmarked ? "Remove bookmark" : "Bookmark", item: "bookmark", run: () => this.toggleBookmark(id) }
    if (this.deps.locked()) return [bookmark]
    const items: MenuItem[] = (["blank", "lined", "grid"] as const).map((template) => ({
      label: `Add ${TEMPLATE_NAMES[template]} page after`,
      item: `add-${template}`,
      run: () => this.addTemplate(id, template),
    }))
    items.push(
      { label: "Add pages from another PDF", item: "join", run: () => void this.join(id) },
      { label: "Rotate left", item: "rotate-left", run: () => this.rotate(id, -1) },
      { label: "Rotate right", item: "rotate-right", run: () => this.rotate(id, 1) },
      bookmark,
      { label: "Delete page", item: "delete", danger: true, run: () => void this.remove(id) },
    )
    return items
  }
}
