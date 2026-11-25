import * as Y from "yjs"
import { LOCAL_ORIGIN, type InkDoc } from "../ink/ink-doc"
import { randomId } from "../ink/stroke-model"
import type { PageSize } from "../viewer/layout"
import { keyForSlot } from "./order-key"
import { inkKey, randomPageId } from "./page-id"
import { buildPages, joinedSources, type PageEntry, type PageInfo, type RawPageMaps, type TemplateKind } from "./page-model"
import { turn } from "./rotation"

// The page list of one PDF in its ink document (Q-A 10.2).
//
// Five top-level Y.Maps, all keyed by page id:
// - "pages-info": the added pages. A plain value that never changes.
// - "pages-order": the order key of a page that was added or moved.
// - "pages-rotation": 0, 90, 180 or 270.
// - "pages-deleted": true. A delete keeps the ink, so Undo can bring it back.
// - "pages-bookmarks": true. Unmark deletes the key.
//
// WHY separate maps and no nested map per page: a nested shared type that
// two devices make at the same time loses one side (unit 1.1). Here two
// devices that change different fields of one page both win. Two devices that
// move or rotate the same page keep one change, which is accepted.
//
// WHY the names "pages-...": the ink arrays are "page-<key>". A page id
// can never make a key that clashes with a map name (page-id.ts).
//
// Each change is one undo step of this device, with the origin of local ink.

const A4: PageSize = { width: 595, height: 842 }

// The five maps of the page list as plain maps.
// WHY a function: the content search of the file list (unit 4.13) reads the page list of a
// file that is not open. It builds the same pages with `buildPages`, with no PageList and no
// undo manager.
export function rawPageMaps(doc: Y.Doc): RawPageMaps {
  return {
    info: new Map(doc.getMap("pages-info").entries()),
    order: new Map(doc.getMap("pages-order").entries()),
    rotation: new Map(doc.getMap("pages-rotation").entries()),
    deleted: new Map(doc.getMap("pages-deleted").entries()),
    bookmarks: new Map(doc.getMap("pages-bookmarks").entries()),
  }
}

export interface NewJoinedPage {
  n: number
  width: number
  height: number
}

// Where a new page goes in relation to a page of the list.
export type Placement = "after" | "before"

export class PageList {
  private readonly info: Y.Map<unknown>
  private readonly order: Y.Map<unknown>
  private readonly rotation: Y.Map<unknown>
  private readonly deleted: Y.Map<unknown>
  private readonly bookmarks: Y.Map<unknown>
  private cache: PageEntry[] | null = null
  private readonly listeners = new Set<() => void>()
  private scheduled = false

  constructor(
    private readonly ink: InkDoc,
    private readonly ownSizes: readonly PageSize[],
    // The SHA-256 of the PDF of the file. A copy of an own page names it.
    private readonly ownSha256: string,
  ) {
    const doc = ink.doc
    this.info = doc.getMap("pages-info")
    this.order = doc.getMap("pages-order")
    this.rotation = doc.getMap("pages-rotation")
    this.deleted = doc.getMap("pages-deleted")
    this.bookmarks = doc.getMap("pages-bookmarks")
    const maps = [this.info, this.order, this.rotation, this.deleted, this.bookmarks]
    ink.undoManager.addToScope(maps)
    for (const map of maps) map.observe(() => this.changed())
  }

  // ---- Reading ----------------------------------------------------------

  // The visible pages in view order.
  entries(): PageEntry[] {
    if (!this.cache) this.cache = buildPages(this.ownSizes, rawPageMaps(this.ink.doc))
    return this.cache
  }

  entry(id: string): PageEntry | null {
    return this.entries().find((entry) => entry.id === id) ?? null
  }

  bookmarked(): PageEntry[] {
    return this.entries().filter((entry) => entry.bookmarked)
  }

  // The SHA-256 of every other PDF that this document uses. The own PDF is
  // not one of them: a copy of an own page names it, and the file keeps it.
  sources(): string[] {
    return joinedSources(new Map(this.info.entries())).filter((sha256) => sha256 !== this.ownSha256)
  }

  // Calls `listener` after any change of the page list, also a remote one.
  // WHY a microtask: one transaction can change several maps.
  onChange(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private changed(): void {
    this.cache = null
    if (this.scheduled) return
    this.scheduled = true
    queueMicrotask(() => {
      this.scheduled = false
      for (const listener of [...this.listeners]) listener()
    })
  }

  // ---- Changes ----------------------------------------------------------

  private step(change: () => void): void {
    this.ink.endStep()
    this.ink.doc.transact(change, LOCAL_ORIGIN)
    this.ink.endStep()
  }

  // The size of the unrotated page that a new page copies.
  private referenceSize(afterId: string | null): PageSize {
    const entries = this.entries()
    const ref = (afterId === null ? null : this.entry(afterId)) ?? entries[entries.length - 1]
    return ref ? { width: ref.width, height: ref.height } : A4
  }

  // The index at which a page goes when it comes after or before `refId`, or
  // at the end when there is no such page.
  private slotAt(refId: string | null, placement: Placement): number {
    const entries = this.entries()
    const index = refId === null ? -1 : entries.findIndex((entry) => entry.id === refId)
    if (index < 0) return entries.length
    return placement === "before" ? index : index + 1
  }

  // Adds a blank, lined or grid page. It has the size of the page `refId`.
  // Returns the id of the new page.
  addTemplate(refId: string | null, template: TemplateKind, placement: Placement = "after"): string {
    const id = randomPageId()
    const size = this.referenceSize(refId)
    const keys = this.entries().map((entry) => entry.orderKey)
    const key = keyForSlot(keys, this.slotAt(refId, placement))
    const info: PageInfo = { k: template, w: size.width, h: size.height }
    this.step(() => {
      this.info.set(id, info)
      this.order.set(id, key)
    })
    return id
  }

  // Adds the given pages of another PDF, in order, after or before a page.
  // Returns the ids of the new pages.
  addJoined(refId: string | null, sha256: string, pages: readonly NewJoinedPage[], placement: Placement = "after"): string[] {
    if (pages.length === 0) return []
    const keys = this.entries().map((entry) => entry.orderKey)
    let slot = this.slotAt(refId, placement)
    const added = pages.map((page) => {
      const key = keyForSlot(keys, slot)
      keys.splice(slot, 0, key)
      slot += 1
      return { id: randomPageId(), key, info: { k: "pdf", sha: sha256, n: page.n, w: page.width, h: page.height } satisfies PageInfo }
    })
    this.step(() => {
      for (const page of added) {
        this.info.set(page.id, page.info)
        this.order.set(page.id, page.key)
      }
    })
    return added.map((page) => page.id)
  }

  // Copies pages with their ink (Q-A 13.4 lines 6 and 7). The copies keep the
  // view order of the sources and go after or before the page `refId`. Each
  // copy is a new page with a new id, the same source and rotation, and new
  // stroke and item ids. A bookmark is not copied. It is one undo step. Returns the ids
  // of the copies.
  copyPages(ids: readonly string[], refId: string, placement: Placement = "after"): string[] {
    const entries = this.entries()
    const wanted = new Set(ids)
    const sources = entries.filter((entry) => wanted.has(entry.id))
    if (sources.length === 0 || !this.entry(refId)) return []
    const keys = entries.map((entry) => entry.orderKey)
    let slot = this.slotAt(refId, placement)
    const copies = sources.map((source) => {
      const key = keyForSlot(keys, slot)
      keys.splice(slot, 0, key)
      slot += 1
      const id = randomPageId()
      // WHY a "pdf" info for an own page: the copy names the PDF by its
      // SHA-256, and the pool serves the open PDF for its own SHA-256.
      const info: PageInfo =
        source.source.kind === "template"
          ? { k: source.source.template, w: source.width, h: source.height }
          : { k: "pdf", sha: source.source.kind === "own" ? this.ownSha256 : source.source.sha256, n: source.source.n, w: source.width, h: source.height }
      // WHY now: the array of the copy joins the undo scope before the step,
      // so Undo removes the copied strokes with the page.
      this.ink.page(inkKey(id))
      this.ink.items.map(inkKey(id))
      return { id, key, info, rotation: source.rotation, strokes: this.ink.strokes(source.inkKey), items: this.ink.items.list(source.inkKey) }
    })
    this.step(() => {
      for (const copy of copies) {
        this.info.set(copy.id, copy.info)
        this.order.set(copy.id, copy.key)
        if (copy.rotation !== 0) this.rotation.set(copy.id, copy.rotation)
        if (copy.strokes.length > 0) this.ink.page(inkKey(copy.id)).push(copy.strokes.map((stroke) => ({ ...stroke, id: randomId() })))
        // WHY: the text boxes, text highlights and comments go with the page.
        // Each copy gets a new id and its own text.
        if (copy.items.length > 0) this.ink.items.addCopies(inkKey(copy.id), copy.items)
      }
    })
    return copies.map((copy) => copy.id)
  }

  // Deletes pages from the view in one undo step. The ink stays. At least one
  // page stays: the call does nothing and returns false when it would delete all.
  removeMany(ids: readonly string[]): boolean {
    const wanted = new Set(ids)
    const doomed = this.entries().filter((entry) => wanted.has(entry.id))
    if (doomed.length === 0 || doomed.length >= this.entries().length) return false
    this.step(() => {
      for (const entry of doomed) this.deleted.set(entry.id, true)
    })
    return true
  }

  // Deletes one page from the view. The last page stays.
  remove(id: string): boolean {
    return this.removeMany([id])
  }

  rotate(id: string, quarterTurns: number): void {
    const entry = this.entry(id)
    if (!entry) return
    this.step(() => this.rotation.set(id, turn(entry.rotation, quarterTurns)))
  }

  toggleBookmark(id: string): void {
    const entry = this.entry(id)
    if (!entry) return
    this.step(() => {
      if (entry.bookmarked) this.bookmarks.delete(id)
      else this.bookmarks.set(id, true)
    })
  }

  // Moves a page to `slot` in the list of the other pages (0 is the first
  // place). Returns false when the page stays where it is.
  move(id: string, slot: number): boolean {
    const entries = this.entries()
    const from = entries.findIndex((entry) => entry.id === id)
    if (from < 0) return false
    const target = Math.max(0, Math.min(entries.length - 1, slot))
    if (target === from) return false
    const keys = entries.filter((entry) => entry.id !== id).map((entry) => entry.orderKey)
    const key = keyForSlot(keys, target)
    this.step(() => this.order.set(id, key))
    return true
  }
}
