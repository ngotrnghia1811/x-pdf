import type * as Y from "yjs"
import { LOCAL_ORIGIN } from "../ink/local-origin"
import { TEXT_BOX_MIN_WIDTH } from "../ink/page-items"
import { diffText, mapIndex } from "../ink/text-diff"
import { TextComposition } from "../ink/text-composition"
import { LINE_HEIGHT } from "../ink/text-layout"
import { rotationMatrix } from "../pages/rotation"
import type { InkDoc } from "../ink/ink-doc"
import { FONT_FAMILY } from "./note-font"
import type { PageColumn } from "./page-column"

// The editor of a text box (unit 3.1): a text field over the page, bound to the
// Y.Text of the item.
//
// WHY a real text field and not a canvas: the keyboard of the iPad, the
// cursor, the selection and the input methods (Vietnamese Telex) work only in
// a real field.
//
// WHY the item exists only after the first letter: a tap that types nothing
// leaves no empty item behind, and no empty step in the undo stack.
//
// WHY the field sits in the stage and not in the scroller: the scroller stops
// the touches of the page (view-input.ts) and would stop the cursor.
//
// One edit session, from open to close, is one undo step. A new box and its
// first text are one step.

export interface TextEditorHost {
  ink: InkDoc
  column: PageColumn
  stage: HTMLElement
  scroller: HTMLElement
  // The page shows or hides the text of the item that is being edited.
  editing(key: string, id: string | null): void
  // A local change of the document (the library keeps the time).
  changed(): void
  undo(): void
  redo(): void
}

export interface TextDraft {
  key: string
  x: number
  y: number
  w: number
  size: number
  color: string
}

// WHY 16: Safari on the iPad zooms the page when a field with a font smaller
// than 16 pixels gets the focus. The field is made 16 pixels or more and the
// transform scales it back.
const MIN_FIELD_FONT = 16
// The width of the grab area of the handle, in CSS pixels on the screen.
const HANDLE_PX = 28

export class TextEditor {
  readonly element: HTMLElement
  private readonly field: HTMLTextAreaElement
  private readonly handle: HTMLElement
  private draft: TextDraft | null = null
  private id: string | null = null
  private text: Y.Text | null = null
  private composing = false
  private readonly composition = new TextComposition()
  private stopItems: (() => void) | null = null
  private readonly onText = (_event: Y.YTextEvent, transaction: Y.Transaction): void => {
    if (transaction.origin === LOCAL_ORIGIN) return
    this.takeRemote()
  }

  constructor(private readonly host: TextEditorHost) {
    this.element = document.createElement("div")
    this.element.className = "text-editor"
    this.element.dataset["noDraw"] = "1"
    this.element.hidden = true
    this.field = document.createElement("textarea")
    this.field.className = "text-edit"
    this.field.rows = 1
    this.field.spellcheck = false
    this.field.setAttribute("aria-label", "Text box")
    this.handle = document.createElement("div")
    this.handle.className = "text-handle"
    this.handle.dataset["noDraw"] = "1"
    this.handle.setAttribute("aria-label", "Change the width of the text box")
    this.element.append(this.field, this.handle)

    this.field.addEventListener("input", () => this.onInput())
    this.field.addEventListener("compositionstart", () => {
      this.composing = true
      this.composition.start(this.text, this.field.value)
    })
    this.field.addEventListener("compositionend", () => {
      this.finishComposition()
    })
    // WHY: the undo of the page covers the text. The undo of the field would
    // change the text without the Y.Text knowing why.
    this.field.addEventListener("beforeinput", (event) => {
      if (event.inputType === "historyUndo") {
        event.preventDefault()
        host.undo()
      } else if (event.inputType === "historyRedo") {
        event.preventDefault()
        host.redo()
      }
    })
    this.field.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        event.stopPropagation()
        this.close()
      }
    })
    this.bindHandle()
  }

  get isOpen(): boolean {
    return this.draft !== null
  }

  get itemId(): string | null {
    return this.id
  }

  get itemKey(): string | null {
    return this.draft?.key ?? null
  }

  contains(target: EventTarget | null): boolean {
    return target instanceof Node && this.element.contains(target)
  }

  // ---- Open and close -------------------------------------------------------

  // Edits a text box that is on the page.
  open(key: string, id: string): boolean {
    const item = this.host.ink.items.get(key, id)
    const text = this.host.ink.items.text(key, id)
    if (!item || item.kind !== "text" || !text) return false
    this.close()
    this.host.ink.endStep()
    this.draft = { key, x: item.x, y: item.y, w: item.w, size: item.size, color: item.color }
    this.id = id
    this.attach(text)
    this.show(item.text)
    return true
  }

  // Starts a box that has no item yet. The item comes with the first letter.
  openNew(draft: TextDraft): void {
    this.close()
    this.host.ink.endStep()
    this.draft = draft
    this.id = null
    this.text = null
    this.show("")
  }

  close(): void {
    const draft = this.draft
    if (!draft) return
    if (this.composing) this.finishComposition()
    const { ink } = this.host
    const id = this.id
    if (id && this.text && this.text.length === 0) {
      // WHY: a box that ends empty is removed (the brief, B1 line 2).
      ink.items.remove(draft.key, id)
      this.host.changed()
    }
    ink.endStep()
    this.detach()
    this.host.editing(draft.key, null)
    this.draft = null
    this.id = null
    this.element.hidden = true
    if (document.activeElement === this.field) this.field.blur()
  }

  // The size or the color changed in the toolbar while the box is open.
  apply(fields: { size?: number; color?: string }): void {
    const draft = this.draft
    if (!draft) return
    if (fields.size !== undefined) draft.size = fields.size
    if (fields.color !== undefined) draft.color = fields.color
    if (this.id) {
      this.host.ink.endStep()
      this.host.ink.items.update(draft.key, new Map([[this.id, fields]]))
      this.host.ink.endStep()
      this.host.changed()
    }
    this.layout()
    this.reposition()
  }

  // ---- Binding ----------------------------------------------------------------

  private attach(text: Y.Text): void {
    this.detach()
    this.text = text
    text.observe(this.onText)
    const draft = this.draft as TextDraft
    // WHY: a change of the item from another device (a move, a delete)
    // moves or closes the field.
    this.stopItems = this.host.ink.items.observe(draft.key, () => this.onItems())
    this.host.editing(draft.key, this.id)
  }

  private detach(): void {
    this.text?.unobserve(this.onText)
    this.text = null
    this.stopItems?.()
    this.stopItems = null
  }

  private onItems(): void {
    const draft = this.draft
    if (!draft || !this.id) return
    const item = this.host.ink.items.get(draft.key, this.id)
    if (!item) {
      // Another device deleted the box. Its edit session ends.
      this.close()
      return
    }
    draft.x = item.x
    draft.y = item.y
    draft.w = item.w
    draft.size = item.size
    draft.color = item.color
    this.layout()
    this.reposition()
  }

  private show(value: string): void {
    this.field.value = value
    this.element.hidden = false
    this.layout()
    this.reposition()
    this.field.focus({ preventScroll: true })
    const end = this.field.value.length
    this.field.setSelectionRange(end, end)
  }

  private onInput(): void {
    const draft = this.draft
    if (!draft || this.composing) return
    const value = this.field.value
    if (!this.id) {
      if (value === "") return
      const id = this.host.ink.items.addText(draft.key, { x: draft.x, y: draft.y, w: draft.w, size: draft.size, color: draft.color, text: value })
      const text = this.host.ink.items.text(draft.key, id) as Y.Text
      this.id = id
      this.attach(text)
      this.host.changed()
      this.layout()
      return
    }
    const text = this.text
    if (!text) return
    const edit = diffText(text.toString(), value)
    if (!edit) return
    this.host.ink.doc.transact(() => {
      if (edit.remove > 0) text.delete(edit.index, edit.remove)
      if (edit.insert) text.insert(edit.index, edit.insert)
    }, LOCAL_ORIGIN)
    this.host.changed()
    this.layout()
  }

  private finishComposition(): void {
    if (!this.composing) return
    this.composing = false
    if (this.text) {
      if (this.composition.finish(this.text, this.field.value)) this.host.changed()
      this.takeRemote()
    } else {
      this.composition.clear()
      this.onInput()
    }
  }

  // The text changed on another device, or by an undo. WHY the caret maps
  // through the edit: the user keeps typing at the same place.
  private takeRemote(): void {
    const text = this.text
    if (!text) return
    if (this.composing) return
    const next = text.toString()
    const edit = diffText(this.field.value, next)
    if (!edit) return
    const start = mapIndex(this.field.selectionStart, edit)
    const end = mapIndex(this.field.selectionEnd, edit)
    this.field.value = next
    this.field.setSelectionRange(start, end)
    this.layout()
  }

  // ---- Place and size --------------------------------------------------------------

  private get factor(): number {
    return Math.max(1, MIN_FIELD_FONT / (this.draft?.size ?? 14))
  }

  // The field gets the font, the width and the height of the box.
  private layout(): void {
    const draft = this.draft
    if (!draft) return
    const k = this.factor
    const style = this.field.style
    style.fontFamily = FONT_FAMILY
    style.fontSize = `${draft.size * k}px`
    style.lineHeight = String(LINE_HEIGHT)
    style.width = `${draft.w * k}px`
    style.color = draft.color
    style.caretColor = draft.color
    style.left = `${draft.x * k}px`
    style.top = `${draft.y * k}px`
    style.height = "auto"
    style.height = `${this.field.scrollHeight}px`
    this.handle.style.left = `${(draft.x + draft.w) * k}px`
    this.handle.style.top = `${draft.y * k}px`
    this.handle.style.height = `${this.field.scrollHeight}px`
  }

  // Puts the field over the page: the page rectangle, the rotation and the zoom.
  reposition(): void {
    const draft = this.draft
    if (!draft) return
    const { column, scroller, stage } = this.host
    const index = column.indexOfKey(draft.key)
    const rect = column.layout.pages[index]
    const entry = column.surfaceAt(index)?.entry
    if (!rect || !entry) return
    const scale = column.layout.scale
    const k = this.factor
    const [a, b, c, d, e, f] = rotationMatrix(entry.rotation, { width: entry.width, height: entry.height })
    const scrollBox = scroller.getBoundingClientRect()
    const stageBox = stage.getBoundingClientRect()
    const ox = rect.x - scroller.scrollLeft + (scrollBox.left - stageBox.left)
    const oy = rect.y - scroller.scrollTop + (scrollBox.top - stageBox.top)
    this.element.style.transform = `translate(${ox}px, ${oy}px) matrix(${(scale * a) / k}, ${(scale * b) / k}, ${(scale * c) / k}, ${(scale * d) / k}, ${scale * e}, ${scale * f})`
    // The handle and the outline keep one size on the screen.
    const unit = k / scale
    this.handle.style.width = `${HANDLE_PX * unit}px`
    this.handle.style.marginLeft = `${(-HANDLE_PX * unit) / 2}px`
    this.handle.style.setProperty("--handle-bar", `${3 * unit}px`)
    this.field.style.outlineWidth = `${1.5 * unit}px`
    this.field.style.outlineOffset = `${3 * unit}px`
  }

  // ---- The width handle ---------------------------------------------------------------

  private bindHandle(): void {
    let dragging = false
    const keepFocus = (event: Event): void => event.preventDefault()
    // WHY: the field keeps the focus, so the keyboard stays open.
    this.handle.addEventListener("mousedown", keepFocus)
    this.handle.addEventListener("touchstart", keepFocus, { passive: false })
    this.handle.addEventListener("pointerdown", (event) => {
      const draft = this.draft
      if (!draft || !this.id) return
      event.preventDefault()
      dragging = true
      this.host.ink.endStep()
      try {
        this.handle.setPointerCapture(event.pointerId)
      } catch {
        // A synthetic event has no real pointer to capture.
      }
    })
    this.handle.addEventListener("pointermove", (event) => {
      const draft = this.draft
      if (!dragging || !draft || !this.id) return
      const index = this.host.column.indexOfKey(draft.key)
      const point = this.host.column.pagePoint(event.clientX, event.clientY, index)
      if (!point) return
      const entry = this.host.column.surfaceAt(index)?.entry
      const limit = entry ? entry.width - draft.x : Infinity
      const width = Math.min(Math.max(TEXT_BOX_MIN_WIDTH, point.x - draft.x), Math.max(TEXT_BOX_MIN_WIDTH, limit))
      this.host.ink.items.update(draft.key, new Map([[this.id, { w: width }]]))
    })
    const end = (): void => {
      if (!dragging) return
      dragging = false
      this.host.ink.endStep()
      this.host.changed()
    }
    this.handle.addEventListener("pointerup", end)
    this.handle.addEventListener("pointercancel", end)
  }
}
