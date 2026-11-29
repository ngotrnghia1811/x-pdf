import type { ToolPrefs } from "../app/prefs"
import type { InkDoc } from "../ink/ink-doc"
import { hitItem } from "../ink/item-geometry"
import { figureScale } from "../figures/figure-scale"
import { TEXT_BOX_WIDTH } from "../ink/page-items"
import { LINE_HEIGHT } from "../ink/text-layout"
import type { PagePoint, PageColumn } from "./page-column"
import { TextEditor } from "./text-editor"
import { CommentCard } from "./comment-card"
import { TextSelect } from "./text-select"
import type { PdfPool } from "./pdf-pool"
import { rotatePoint } from "../pages/rotation"
import { menuPosition } from "./lasso-overlay"

// The tools that put items on the page with a tap or a drag (unit 3.1): the
// text box tool, the select text tool and the comment tool. This class takes
// the taps and the drags from the view, and it owns the editor, the card and
// the menu of those tools.
//
// A tap is a contact that moves less than TAP_SLOP_PX. WHY: a stylus tip
// moves a little, and a finger tap is the same.

const TAP_SLOP_PX = 8
// The reach of a tap on a small item, in CSS pixels.
const HIT_SLOP_PX = 6
// The space between a new text box and the edge of the page, in page units.
const EDGE = 8

export interface ItemToolsOptions {
  ink: InkDoc
  column: PageColumn
  stage: HTMLElement
  scroller: HTMLElement
  pool: PdfPool
  colors(): readonly string[]
  message(text: string): void
  prefs(): ToolPrefs
  locked(): boolean
  // True for a figure (unit 4.14): the text size follows the picture width (Q-A 3:5.3).
  figure?: boolean
  changed(): void
  undo(): void
  redo(): void
}

interface Contact {
  pointerId: number
  x: number
  y: number
  moved: boolean
}

export class ItemTools {
  readonly editor: TextEditor
  readonly card: CommentCard
  readonly select: TextSelect
  private readonly icons = document.createElement("div")
  private contact: Contact | null = null
  // The pointer whose tap only closed an editor. It starts nothing more.
  private consumed: number | null = null
  private readonly onDown: (event: PointerEvent) => void
  // The comments that the search finds, and the current one (Q-A 19.2 line 4).
  private noteHits: ReadonlySet<string> = new Set()
  private noteCurrent: string | null = null

  constructor(private readonly options: ItemToolsOptions) {
    this.editor = new TextEditor({
      ink: options.ink,
      column: options.column,
      stage: options.stage,
      scroller: options.scroller,
      editing: (key, id) => options.column.surfaceAt(options.column.indexOfKey(key))?.setEditing(id),
      changed: () => options.changed(),
      undo: () => options.undo(),
      redo: () => options.redo(),
    })
    options.stage.append(this.editor.element)
    this.card = new CommentCard(options.ink, options.changed, options.undo, options.redo)
    this.select = new TextSelect(options)
    this.icons.className = "note-icons"
    options.stage.append(this.icons, this.card.element)
    // WHY the capture phase on the document: a touch on the page never blurs
    // the field (view-input.ts stops the touch), so a tap outside must close it.
    this.onDown = (event) => {
      // WHY a reset: a mouse always has pointer id 1. An old mark must not
      // block the next tap.
      this.consumed = null
      const target = event.target as Element | null
      if (target?.closest?.(".note-icon, .comment-card, .text-select-menu")) return
      if (!this.card.element.hidden) {
        this.card.close()
        this.consumed = event.pointerId
      }
      if (!this.select.menu.hidden && !target?.closest?.(".view-bar")) this.select.clear()
      if (!this.editor.isOpen) return
      if (this.editor.contains(target)) return
      // The toolbar and its pickers change the tool, the color and the size of
      // the open box, so they leave it open.
      if (target?.closest?.(".view-bar, .color-picker, .menu")) return
      this.editor.close()
      this.consumed = event.pointerId
    }
    document.addEventListener("pointerdown", this.onDown, true)
  }

  destroy(): void {
    document.removeEventListener("pointerdown", this.onDown, true)
    this.editor.close()
    this.editor.element.remove()
    this.card.close()
    this.card.element.remove()
    this.select.destroy()
    this.icons.remove()
  }

  // True while a stylus or mouse contact of these tools is down.
  get active(): boolean {
    return this.contact !== null
  }

  reposition(): void {
    this.editor.reposition()
    this.select.reposition()
    this.refreshNotes()
  }

  // The toolbar changed the tool, a color or a size.
  prefsChanged(prefs: ToolPrefs): void {
    if (prefs.tool !== "comment") this.card.close()
    if (prefs.tool !== "select-text") this.select.clear()
    if (prefs.tool !== "text") {
      this.editor.close()
      return
    }
    const key = this.editor.itemKey
    if (this.editor.isOpen && key !== null) this.editor.apply({ size: prefs.text.width * this.scaleAt(this.options.column.indexOfKey(key)), color: prefs.text.color })
  }

  // The size factor of a page: 1 for a PDF, the picture width over 1000 for a figure (Q-A 3:5.3).
  private scaleAt(index: number): number {
    return this.options.figure === true ? figureScale(this.options.column.surfaceAt(index)?.entry.width) : 1
  }

  // Lock turned on: nothing stays open.
  lockOn(): void {
    this.editor.close()
    this.card.close()
    this.select.clear()
    this.contact = null
  }

  // ---- Contacts ----------------------------------------------------------------

  // True when the tool of the bar uses a tap on the page.
  uses(tool: ToolPrefs["tool"]): boolean {
    return tool === "text" || tool === "comment" || tool === "select-text"
  }

  // A stylus or mouse contact starts. Returns true when the view must send
  // the moves and the end.
  consume(event: PointerEvent): boolean {
    if (this.consumed !== event.pointerId) return false
    this.consumed = null
    return true
  }

  start(event: PointerEvent): boolean {
    if (this.consume(event)) return false
    if (!this.uses(this.options.prefs().tool)) return false
    if (this.options.prefs().tool === "select-text" && !this.select.start(event)) return false
    this.contact = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, moved: false }
    return true
  }

  move(event: PointerEvent): void {
    if (this.options.prefs().tool === "select-text") this.select.move(event)
    const contact = this.contact
    if (contact && Math.hypot(event.clientX - contact.x, event.clientY - contact.y) > TAP_SLOP_PX) contact.moved = true
  }

  end(event: PointerEvent | null): void {
    const contact = this.contact
    this.contact = null
    if (contact && this.options.prefs().tool === "select-text") { this.select.end(event); return }
    if (!contact || !event || contact.moved) return
    this.tap(event.clientX, event.clientY)
  }

  cancel(): void {
    this.contact = null
    this.select.clear()
  }

  // A finger tap. WHY a separate call: a finger never draws (view-input.ts).
  fingerTap(event: PointerEvent): void {
    if (this.consumed === event.pointerId) {
      this.consumed = null
      return
    }
    if (this.options.locked() || !this.uses(this.options.prefs().tool)) return
    this.tap(event.clientX, event.clientY)
  }

  private tap(clientX: number, clientY: number): void {
    const point = this.options.column.pagePoint(clientX, clientY)
    if (!point?.inside) return
    if (this.options.prefs().tool === "text") this.tapText(point)
    if (this.options.prefs().tool === "comment") {
      this.options.ink.endStep()
      const id = this.options.ink.items.addNote(point.key, { x: point.x, y: point.y })
      this.card.open(point.key, id, true)
      this.options.changed()
      this.refreshNotes()
    }
  }

  // The search marks the icons of the matching comments.
  setNoteHits(hits: ReadonlySet<string>, currentId: string | null): void {
    this.noteHits = hits
    this.noteCurrent = currentId
    this.refreshNotes()
  }

  // The search shows a comment. WHY no focus: the search field keeps its cursor.
  showNote(key: string | null, id: string | null): void {
    if (key === null || id === null) {
      this.card.close()
      return
    }
    this.editor.close()
    this.card.open(key, id, false, false)
    this.refreshNotes()
  }

  // Only visible pages get buttons. Buttons keep a finger-sized target at
  // every zoom. The lasso bypasses them and selects their page-space bounds.
  refreshNotes(): void {
    const { column, ink, stage, scroller } = this.options
    this.icons.replaceChildren()
    for (const [index, rect] of column.layout.pages.entries()) {
      if (rect.y + rect.height < scroller.scrollTop || rect.y > scroller.scrollTop + scroller.clientHeight) continue
      const entry = column.surfaceAt(index)?.entry
      if (!entry) continue
      for (const item of ink.items.list(entry.inkKey)) {
        if (item.kind !== "note") continue
        const p = rotatePoint(entry.rotation, entry, { x: item.x, y: item.y })
        const left = rect.x + p.x * column.layout.scale - scroller.scrollLeft
        const top = rect.y + p.y * column.layout.scale - scroller.scrollTop
        const button = document.createElement("button")
        button.type = "button"
        button.className = "note-icon"
        button.dataset["noDraw"] = "1"
        button.dataset["id"] = item.id
        button.dataset["pageId"] = entry.id
        if (this.noteHits.has(item.id)) button.classList.add("hit")
        if (this.noteCurrent === item.id) button.classList.add("current")
        button.setAttribute("aria-label", "Open comment")
        button.textContent = "▤"
        Object.assign(button.style, { left: `${left}px`, top: `${top}px` })
        button.addEventListener("click", () => {
          if (this.options.locked()) return
          this.editor.close()
          this.card.open(entry.inkKey, item.id)
          this.refreshNotes()
        })
        this.icons.append(button)
        if (this.card.key === entry.inkKey && this.card.id === item.id) {
          const pos = menuPosition({ left, top, width: 28, height: 28 }, { width: this.card.element.offsetWidth, height: this.card.element.offsetHeight }, { width: stage.clientWidth, height: stage.clientHeight })
          Object.assign(this.card.element.style, { left: `${pos.left}px`, top: `${pos.top}px` })
        }
      }
    }
    if (this.card.key && column.indexOfKey(this.card.key) < 0) this.card.close()
    this.refreshNoteVisibility()
  }

  // The live lasso layer draws a moved note. Hide its old button until pen up.
  refreshNoteVisibility(): void {
    for (const button of this.icons.querySelectorAll<HTMLButtonElement>(".note-icon")) {
      const surface = this.options.column.surfaceById(button.dataset["pageId"] ?? "")
      button.style.visibility = surface?.isHidden(button.dataset["id"] ?? "") ? "hidden" : ""
    }
  }

  // ---- Text boxes ----------------------------------------------------------------

  private tapText(point: PagePoint): void {
    const { ink, column } = this.options
    const slop = HIT_SLOP_PX / column.layout.scale
    const hit = ink.items
      .list(point.key)
      .filter((item) => item.kind === "text")
      .reverse()
      .find((item) => hitItem(item, point.x, point.y, slop))
    if (hit) {
      this.editor.open(point.key, hit.id)
      return
    }
    const entry = column.surfaceAt(point.index)?.entry
    if (!entry) return
    const { width: picked, color } = this.options.prefs().text
    // WHY: on a figure the size, the box width and the edge follow the picture width (Q-A 3:5.3).
    const k = this.scaleAt(point.index)
    const size = picked * k
    const edge = EDGE * k
    const w = Math.max(40 * k, Math.min(TEXT_BOX_WIDTH * k, entry.width - 2 * edge))
    const x = Math.min(Math.max(edge, point.x), Math.max(edge, entry.width - edge - w))
    // WHY: the first line is centered on the tap.
    const y = Math.min(Math.max(edge / 2, point.y - (LINE_HEIGHT * size) / 2), Math.max(edge / 2, entry.height - edge / 2 - LINE_HEIGHT * size))
    this.editor.openNew({ key: point.key, x, y, w, size, color })
  }
}
