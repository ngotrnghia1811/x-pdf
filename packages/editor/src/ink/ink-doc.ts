import * as Y from "yjs"
import type { EraserSweep } from "./eraser"
import { pointBounds, splitStroke, sweepHitsStroke } from "./eraser"
import { ItemStore } from "./item-store"
import { LOCAL_ORIGIN } from "./local-origin"
import { allowPictureUndoDelete } from "./picture-undo"
import type { PageInk } from "./page-items"
import { isStrokeItem, strokePiece, strokePoints, type StrokeItem } from "./stroke-model"
import { inkKey, ownPageId } from "../pages/page-id"

// The ink of one PDF: one Yjs document per file.
//
// WHY one top-level Y.Array per page ("page-1", "page-2", ...): top-level
// types merge by name when two devices sync. A nested array under a map key
// that two devices make at the same time loses the strokes of one device.
// Unit 1.5 adds pages with random ids ("page-<id>") and five top-level maps
// for the page list (pages/page-list.ts). The same rule holds for them.
//
// WHY the local origin (ink/local-origin.ts): the UndoManager tracks only the
// changes of this device. A stroke that comes from another device (unit 1.2)
// has another origin, so undo never removes it (Q-A 5.3 line 5).
//
// The text boxes, text highlights and comments of unit 3.1 sit in the
// ItemStore (ink/item-store.ts). They share the UndoManager with the strokes.
//
// Every method that takes `key` takes the key of the page array, which is
// `inkKey(pageId)` or `pageKey(pageNumber)`.

export { LOCAL_ORIGIN }

// The key of page `pageNumber` of the own PDF.
export function pageKey(pageNumber: number): string {
  return inkKey(ownPageId(pageNumber))
}

export class InkDoc {
  readonly undoManager: Y.UndoManager
  readonly items: ItemStore
  private readonly pages = new Map<string, Y.Array<StrokeItem>>()

  constructor(
    readonly doc: Y.Doc,
    pageCount: number,
  ) {
    // WHY a long captureTimeout and stopCapturing(): one eraser drag can touch
    // many strokes in many transactions, and it must be one undo step. The
    // caller ends each step with endStep(). A timeout of 0 would make each
    // touched stroke a step of its own.
    this.undoManager = new Y.UndoManager([], { doc, trackedOrigins: new Set([LOCAL_ORIGIN]), captureTimeout: 24 * 60 * 60 * 1000, deleteFilter: allowPictureUndoDelete })
    this.items = new ItemStore(doc, this.undoManager)
    for (let n = 1; n <= pageCount; n++) {
      this.page(pageKey(n))
      this.items.map(pageKey(n))
    }
  }

  // The array of a page. It also joins the undo scope.
  page(key: string): Y.Array<StrokeItem> {
    let array = this.pages.get(key)
    if (!array) {
      array = this.doc.getArray<StrokeItem>(key)
      this.pages.set(key, array)
      this.undoManager.addToScope(array)
    }
    return array
  }

  strokes(key: string): StrokeItem[] {
    return this.page(key).toArray().filter(isStrokeItem)
  }

  // What a page shows: its strokes and its items.
  content(key: string): PageInk {
    return { strokes: this.strokes(key), items: this.items.list(key) }
  }

  // Call this at the start and at the end of each user action (a stroke or
  // an eraser drag). Each action is then one undo step.
  endStep(): void {
    this.undoManager.stopCapturing()
  }

  addStroke(key: string, stroke: StrokeItem): void {
    this.doc.transact(() => this.page(key).push([stroke]), LOCAL_ORIGIN)
  }

  // Removes the strokes that the sweep touches. Returns the count.
  eraseWhole(key: string, sweep: EraserSweep): number {
    const array = this.page(key)
    const hits: number[] = []
    array.toArray().forEach((item, index) => {
      if (isStrokeItem(item) && nearSweep(item, sweep) && sweepHitsStroke(strokePoints(item), item.width, sweep)) hits.push(index)
    })
    if (hits.length === 0) return 0
    this.doc.transact(() => {
      for (let i = hits.length - 1; i >= 0; i--) array.delete(hits[i] as number, 1)
    }, LOCAL_ORIGIN)
    return hits.length
  }

  // Cuts the strokes that the sweep touches. Each cut stroke goes, and its
  // pieces take its place in the same transaction. Returns the count of cut
  // strokes.
  erasePart(key: string, sweep: EraserSweep): number {
    const array = this.page(key)
    const cuts: { index: number; pieces: StrokeItem[] }[] = []
    array.toArray().forEach((item, index) => {
      if (!isStrokeItem(item) || !nearSweep(item, sweep)) return
      const pieces = splitStroke(strokePoints(item), item.width, sweep)
      if (pieces) cuts.push({ index, pieces: pieces.map((points) => strokePiece(item, points)) })
    })
    if (cuts.length === 0) return 0
    this.doc.transact(() => {
      for (let i = cuts.length - 1; i >= 0; i--) {
        const cut = cuts[i] as { index: number; pieces: StrokeItem[] }
        array.delete(cut.index, 1)
        if (cut.pieces.length > 0) array.insert(cut.index, cut.pieces)
      }
    }, LOCAL_ORIGIN)
    return cuts.length
  }

  // Adds strokes (the copies of Duplicate) in one transaction.
  addStrokes(key: string, strokes: StrokeItem[]): void {
    if (strokes.length === 0) return
    this.doc.transact(() => this.page(key).push(strokes), LOCAL_ORIGIN)
  }

  // The lasso actions: each stroke with an id in `changes` goes, and its new
  // stroke (or nothing, for a delete) takes its place in the same transaction.
  // WHY the same place: the order of the strokes is the order of painting.
  // WHY a lookup by id now: a stroke that another device erased is not in the
  // array any more. It is skipped and never comes back. Returns the new
  // strokes that went in.
  replaceStrokes(key: string, changes: ReadonlyMap<string, StrokeItem | null>): StrokeItem[] {
    const array = this.page(key)
    const found: { index: number; next: StrokeItem | null }[] = []
    array.toArray().forEach((item, index) => {
      if (!isStrokeItem(item) || !changes.has(item.id)) return
      found.push({ index, next: changes.get(item.id) ?? null })
    })
    if (found.length === 0) return []
    this.doc.transact(() => {
      for (let i = found.length - 1; i >= 0; i--) {
        const hit = found[i] as { index: number; next: StrokeItem | null }
        array.delete(hit.index, 1)
        if (hit.next) array.insert(hit.index, [hit.next])
      }
    }, LOCAL_ORIGIN)
    return found.flatMap((hit) => (hit.next ? [hit.next] : []))
  }

  destroy(): void {
    this.undoManager.destroy()
  }
}

// A quick test on the bounds before the exact test.
function nearSweep(stroke: StrokeItem, sweep: EraserSweep): boolean {
  const b = pointBounds(strokePoints(stroke), stroke.width / 2 + sweep.radius)
  return Math.max(sweep.ax, sweep.bx) >= b.minX && Math.min(sweep.ax, sweep.bx) <= b.maxX && Math.max(sweep.ay, sweep.by) >= b.minY && Math.min(sweep.ay, sweep.by) <= b.maxY
}
