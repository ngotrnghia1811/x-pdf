import * as Y from "yjs"
import { LOCAL_ORIGIN } from "./local-origin"
import { byTime, readItem, type PageItem } from "./page-items"
import { randomId } from "./stroke-model"
import { isPicture, type Crop, type PictureItem } from "./picture-item"

// The items of the pages of one PDF: text boxes, text highlights and comments
// (unit 3.1).
//
// WHY one top-level Y.Map for each page ("items-page-3"): top-level types
// merge by name when two devices sync. The item under a random id is a Y.Map.
// A fresh random id cannot clash, so two devices that add an item at the same
// time keep both. The code never makes a nested type under a fixed key: two
// devices would make it at the same time, and one side would be lost.
//
// WHY the Y.Text in the same transaction as its item: a reader never sees a
// text box with no text field.
//
// An edit of an item that another device deleted does nothing: the Y.Map of
// the item is gone, and the edit of a part of it goes with it.

export interface ItemFields {
  x?: number
  y?: number
  w?: number
  size?: number
  color?: string
  boxes?: number[]
  h?: number
  crop?: Crop
}

export const itemsKey = (pageKey: string): string => `items-${pageKey}`

export class ItemStore {
  private readonly maps = new Map<string, Y.Map<Y.Map<unknown>>>()

  constructor(
    private readonly doc: Y.Doc,
    private readonly undoManager: Y.UndoManager,
  ) {}

  // The map of a page. It also joins the undo scope.
  map(key: string): Y.Map<Y.Map<unknown>> {
    let map = this.maps.get(key)
    if (!map) {
      map = this.doc.getMap<Y.Map<unknown>>(itemsKey(key))
      this.maps.set(key, map)
      this.undoManager.addToScope(map)
    }
    return map
  }

  list(key: string): PageItem[] {
    const items: PageItem[] = []
    this.map(key).forEach((value, id) => {
      const item = value instanceof Y.Map ? readItem(id, value) : null
      if (item) items.push(item)
    })
    return items.sort(byTime)
  }

  get(key: string, id: string): PageItem | null {
    const value = this.map(key).get(id)
    return value instanceof Y.Map ? readItem(id, value) : null
  }

  // The shared text of a text box or a comment.
  text(key: string, id: string): Y.Text | null {
    const text = this.map(key).get(id)?.get("tx")
    return text instanceof Y.Text ? text : null
  }

  addText(key: string, input: { x: number; y: number; w: number; size: number; color: string; text?: string }): string {
    return this.put(key, { kind: "text", x: input.x, y: input.y, w: input.w, size: input.size, color: input.color, text: input.text ?? "", boxes: [] })
  }

  addNote(key: string, input: { x: number; y: number; text?: string }): string {
    return this.put(key, { kind: "note", x: input.x, y: input.y, w: 0, size: 0, color: "#000000", text: input.text ?? "", boxes: [] })
  }

  addHighlight(key: string, input: { boxes: number[]; color: string; text: string }): string {
    return this.put(key, { kind: "hl", x: 0, y: 0, w: 0, size: 0, color: input.color, text: input.text, boxes: input.boxes })
  }

  addPicture(key: string, input: Omit<PictureItem, "id" | "t" | "kind" | "size" | "color" | "text" | "boxes">): string {
    return this.putMany(key, [{ ...input, id: "", t: 0, kind: "pic", size: 0, color: "#000000", text: "", boxes: [] } as PictureItem])[0] as string
  }

  // New items with the fields of `items` and new ids. Duplicate and the copy of
  // a page use it. Returns the new ids in the same order.
  addCopies(key: string, items: readonly PageItem[]): string[] {
    return this.putMany(key, items)
  }

  // The lasso actions and the editor: each item in `changes` gets its new
  // fields, or goes if the value is null. An item that is not there is skipped.
  update(key: string, changes: ReadonlyMap<string, ItemFields | null>): boolean {
    const map = this.map(key)
    const found = [...changes.keys()].filter((id) => map.get(id) instanceof Y.Map)
    if (found.length === 0) return false
    this.doc.transact(() => {
      for (const id of found) {
        const fields = changes.get(id)
        if (fields === null || fields === undefined) {
          map.delete(id)
          continue
        }
        const item = map.get(id) as Y.Map<unknown>
        if (item.get("k") === "pic") {
          // WHY: an unchanged crop edge must not conflict with a remote move.
          for (const field of ["x", "y", "w", "h", "crop"] as const) {
            const value = fields[field]
            if (value !== undefined && item.get(field) !== value) item.set(field, value)
          }
          continue
        }
        if (fields.x !== undefined) item.set("x", fields.x)
        if (fields.y !== undefined) item.set("y", fields.y)
        if (fields.w !== undefined) item.set("w", fields.w)
        if (fields.size !== undefined) item.set("s", fields.size)
        if (fields.color !== undefined) item.set("c", fields.color)
        if (fields.boxes !== undefined) item.set("b", fields.boxes)
      }
    }, LOCAL_ORIGIN)
    return true
  }

  remove(key: string, id: string): boolean {
    return this.update(key, new Map([[id, null]]))
  }

  // A listener for every change of the items of a page, also the typing in
  // a text. Returns the function that stops it.
  observe(key: string, listener: () => void): () => void {
    const map = this.map(key)
    map.observeDeep(listener)
    return () => map.unobserveDeep(listener)
  }

  private put(key: string, item: Omit<PageItem, "id" | "t">): string {
    return this.putMany(key, [{ ...item, id: "", t: 0 }])[0] as string
  }

  private putMany(key: string, items: readonly PageItem[]): string[] {
    const map = this.map(key)
    const ids: string[] = []
    const now = Date.now()
    this.doc.transact(() => {
      items.forEach((source, index) => {
        const id = randomId()
        const item = new Y.Map<unknown>()
        map.set(id, item)
        item.set("k", source.kind)
        // WHY the index: items made in one action keep their order.
        item.set("t", now + index)
        item.set("x", source.x)
        item.set("y", source.y)
        if (isPicture(source)) {
          for (const field of ["sha256", "w", "h", "crop", "naturalWidth", "naturalHeight", "device"] as const) item.set(field, source[field])
        }
        if (source.kind === "text") {
          item.set("w", source.w)
          item.set("s", source.size)
          item.set("c", source.color)
        }
        if (source.kind === "hl") {
          item.set("c", source.color)
          item.set("b", source.boxes)
          item.set("h", source.text)
        }
        if (source.kind === "text" || source.kind === "note") {
          const text = new Y.Text()
          item.set("tx", text)
          if (source.text) text.insert(0, source.text)
        }
        ids.push(id)
      })
    }, LOCAL_ORIGIN)
    return ids
  }
}
