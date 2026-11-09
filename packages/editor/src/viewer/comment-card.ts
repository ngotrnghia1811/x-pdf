import type * as Y from "yjs"
import type { InkDoc } from "../ink/ink-doc"
import { LOCAL_ORIGIN } from "../ink/local-origin"
import { diffText, mapIndex } from "../ink/text-diff"
import { TextComposition } from "../ink/text-composition"

export class CommentCard {
  readonly element = document.createElement("div")
  private readonly field = document.createElement("textarea")
  private text: Y.Text | null = null
  private stop: (() => void) | null = null
  private composing = false
  private readonly composition = new TextComposition()
  key: string | null = null
  id: string | null = null
  private readonly remote = (_event: Y.YTextEvent, tx: Y.Transaction): void => {
    if (tx.origin === LOCAL_ORIGIN) return
    this.takeRemote()
  }

  constructor(private readonly ink: InkDoc, private readonly changed: () => void, undo: () => void, redo: () => void) {
    this.element.className = "comment-card"
    this.element.dataset["noDraw"] = "1"
    this.element.hidden = true
    this.field.className = "comment-edit"
    this.field.setAttribute("aria-label", "Comment")
    this.field.placeholder = "Write a comment"
    const remove = document.createElement("button")
    remove.type = "button"
    remove.textContent = "Delete"
    remove.dataset["action"] = "comment-delete"
    remove.addEventListener("click", () => {
      const { key, id } = this
      this.close()
      if (key && id) { ink.items.remove(key, id); ink.endStep(); changed() }
    })
    this.element.append(this.field, remove)
    this.field.addEventListener("input", () => {
      if (!this.text || this.composing) return
      const edit = diffText(this.text.toString(), this.field.value)
      if (!edit) return
      ink.doc.transact(() => {
        if (edit.remove) this.text!.delete(edit.index, edit.remove)
        if (edit.insert) this.text!.insert(edit.index, edit.insert)
      }, LOCAL_ORIGIN)
      changed()
    })
    this.field.addEventListener("compositionstart", () => {
      this.composing = true
      this.composition.start(this.text, this.field.value)
    })
    this.field.addEventListener("compositionend", () => {
      this.finishComposition()
    })
    this.field.addEventListener("beforeinput", (event) => {
      if (event.inputType === "historyUndo" || event.inputType === "historyRedo") {
        event.preventDefault()
        if (event.inputType === "historyUndo") undo()
        else redo()
      }
    })
    this.field.addEventListener("keydown", (event) => {
      if (event.key === "Escape") { event.stopPropagation(); this.close() }
      if (event.metaKey && event.key.toLowerCase() === "z") {
        event.preventDefault()
        event.stopPropagation()
        if (event.shiftKey) redo()
        else undo()
      }
    })
  }

  // `focus` false opens the card without the cursor. WHY: the search shows a
  // comment while the user types in the search field.
  open(key: string, id: string, fresh = false, focus = true): void {
    this.close()
    const text = this.ink.items.text(key, id)
    if (!text) return
    if (!fresh) this.ink.endStep()
    this.key = key
    this.id = id
    this.text = text
    this.field.value = text.toString()
    text.observe(this.remote)
    this.stop = this.ink.items.observe(key, () => {
      if (!this.ink.items.get(key, id)) this.close()
    })
    this.element.hidden = false
    if (focus) this.field.focus({ preventScroll: true })
  }

  close(): void {
    if (!this.text) return
    if (this.composing) this.finishComposition()
    this.text?.unobserve(this.remote)
    this.stop?.()
    this.stop = null
    this.text = null
    this.key = this.id = null
    this.composing = false
    this.element.hidden = true
    this.ink.endStep()
    this.field.blur()
  }

  private takeRemote(): void {
    if (!this.text) return
    if (this.composing) return
    const next = this.text.toString()
    const edit = diffText(this.field.value, next)
    if (!edit) return
    const start = mapIndex(this.field.selectionStart, edit)
    const end = mapIndex(this.field.selectionEnd, edit)
    this.field.value = next
    this.field.setSelectionRange(start, end)
  }

  private finishComposition(): void {
    this.composing = false
    if (!this.text) return
    if (this.composition.finish(this.text, this.field.value)) this.changed()
    this.takeRemote()
  }
}
