import * as Y from "yjs"
import { LOCAL_ORIGIN } from "./local-origin"
import { diffText } from "./text-diff"

// Keep an IME candidate local until it is confirmed. Relative positions name
// the original characters, so a remote insert during composition is never
// mistaken for text that the local field deleted.
export class TextComposition {
  private base = ""
  private positions: Y.RelativePosition[] = []

  start(text: Y.Text | null, value: string): void {
    this.base = value
    this.positions = text ? Array.from({ length: value.length + 1 }, (_, i) => Y.createRelativePositionFromTypeIndex(text, i, 0)) : []
  }

  finish(text: Y.Text, value: string): boolean {
    const edit = diffText(this.base, value)
    if (!edit || !text.doc) { this.clear(); return false }
    const doc = text.doc
    const at = (index: number): number | null => {
      const pos = this.positions[index]
      if (!pos) return null
      const absolute = Y.createAbsolutePositionFromRelativePosition(pos, doc)
      return absolute?.type === text ? absolute.index : null
    }
    const insertion = at(edit.index)
    // Capture indexes before deleting. Adjacent original characters form a
    // single deletion, while concurrent inserted characters form a gap.
    const indexes: number[] = []
    for (let i = edit.index; i < edit.index + edit.remove; i++) {
      const from = at(i)
      if (from === null || from >= text.length) continue
      const original = this.positions[i]?.item
      const current = Y.createRelativePositionFromTypeIndex(text, from, 0).item
      if (original && current && original.client === current.client && original.clock === current.clock) indexes.push(from)
    }
    doc.transact(() => {
      for (let i = indexes.length - 1; i >= 0;) {
        const end = indexes[i]!
        let start = end
        while (i > 0 && indexes[i - 1] === start - 1) { i--; start-- }
        text.delete(start, end - start + 1)
        i--
      }
      if (edit.insert && insertion !== null) text.insert(Math.min(insertion, text.length), edit.insert)
    }, LOCAL_ORIGIN)
    this.clear()
    return true
  }

  clear(): void { this.base = ""; this.positions = [] }
}
