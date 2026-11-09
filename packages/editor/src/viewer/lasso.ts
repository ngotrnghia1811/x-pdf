import type { PinStore } from "../app/pins"
import type { InkDoc } from "../ink/ink-doc"
import { itemBox, selectItems, transformedFields, transformedItem, unionBox } from "../ink/item-geometry"
import type { ItemFields } from "../ink/item-store"
import { loopLength, MIN_LOOP_LENGTH, selectStrokes } from "../ink/lasso-select"
import {
  copyTransform,
  CORNERS,
  cornerPoint,
  cornerTarget,
  isIdentity,
  moveTransform,
  NO_TRANSFORM,
  padBox,
  resizeTransform,
  selectionBounds,
  transformBox,
  transformStroke,
  type Box,
  type Corner,
  type Transform,
} from "../ink/lasso-transform"
import { pointBounds } from "../ink/eraser"
import type { PageItem } from "../ink/page-items"
import { strokeCopy, type StrokeItem } from "../ink/stroke-model"
import { rotatePoint } from "../pages/rotation"
import { paintSaved } from "./ink-paint"
import { paintNoteGlyphs, paintTextBoxes, paintTextHighlights } from "./item-paint"
import { LassoOverlay, type Covered, type ScreenRect } from "./lasso-overlay"
import type { PageColumn } from "./page-column"
import { isPicture } from "../ink/picture-item"
import type { PictureCache } from "./picture-cache"
import { PictureCrop } from "./picture-crop"
import { hitItem } from "../ink/item-geometry"

// The lasso: draw a loop around ink, then move, resize, recolor, duplicate or
// delete it, or take a Screenshot of the area (Q-A 14.4).
//
// Unit 3.1: the loop also selects text boxes, text highlights and comments.
// A resize scales the font size and the width of a text box together. A
// comment moves but keeps its size. The items change in place (the Y.Map of
// the item), so a move of an item is one transaction with the strokes.
//
// WHY view state: the selection belongs to this screen. It never enters Yjs,
// and another device sees only the result, at pen up.
//
// WHY a delete and an insert for each change: a saved stroke never changes
// in place (ink/stroke-model.ts). One Yjs transaction does all strokes of one
// action, so the action is one undo step of this device.
//
// Merge result of two devices: if both move the same stroke while offline,
// both copies stay. If one erases a stroke while the other moves it, the moved
// stroke stays. WHY accepted: no stroke is lost, and the user can delete the
// copy (the brief of unit 2.2).

// How close a pen must be to a corner to grab it, in CSS pixels. WHY 24: a
// stylus tip and a finger need a target bigger than the 10 px handle.
const HANDLE_REACH = 24

// A new loop point must be this far (CSS pixels) from the last one.
const LOOP_STEP_PX = 1.5

// A loop with a box smaller than this (CSS pixels) is a tap.
const MIN_AREA_PX = 12

// The box of a selection shows at least this wide and this high (CSS pixels).
// WHY 44 (Q-A 19.2 line 6): a single line has a box with no height. Padded to
// the size of a finger target, its corner handles stay within reach.
const MIN_BOX_PX = 44

export interface LassoRequest {
  key: string
  box: Box
  // True when the box wraps selected ink (the picture then adds a margin).
  ink: boolean
}

export interface LassoOptions {
  ink: InkDoc
  column: PageColumn
  pins: PinStore
  // Draws the live canvas again.
  repaint(): void
  // A local change of the document (the library keeps the time).
  changed(): void
  screenshot(request: LassoRequest): void
  // The width that a panel covers at the left and at the right of the stage.
  covered(): Covered
  pictures: PictureCache
}

interface Selection {
  key: string
  strokes: StrokeItem[]
  items: PageItem[]
  // The bounds of the strokes and items (or of the loop, when nothing is inside).
  box: Box
}

// What an action leaves selected: the new strokes and the ids of the items.
interface Next {
  strokes: StrokeItem[]
  ids: string[]
}

function holdsInk(selection: Selection): boolean {
  return selection.strokes.length + selection.items.length > 0
}

function boundsOf(strokes: StrokeItem[], items: PageItem[]): Box | null {
  let box = selectionBounds(strokes)
  for (const item of items) box = unionBox(box, itemBox(item))
  return box
}

type Gesture =
  | { kind: "loop"; key: string; index: number; points: number[]; color: string }
  | { kind: "move"; origin: { x: number; y: number }; transform: Transform }
  | { kind: "resize"; corner: Corner; start: { x: number; y: number }; transform: Transform }

// True when two reads of one item show the same thing.
function sameItem(a: PageItem, b: PageItem): boolean {
  if (isPicture(a) && isPicture(b)) return a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h && a.crop.every((v, i) => v === b.crop[i])
  return a.x === b.x && a.y === b.y && a.w === b.w && a.size === b.size && a.color === b.color && a.text === b.text && a.boxes.length === b.boxes.length && a.boxes.every((v, i) => v === b.boxes[i])
}

export class Lasso {
  readonly overlay: LassoOverlay
  private selection: Selection | null = null
  private gesture: Gesture | null = null
  // True while this device writes. WHY: the page observer then must not clear
  // the selection that the action just made.
  private writing = false
  private frame = 0
  private readonly crop: PictureCrop

  constructor(private readonly options: LassoOptions) {
    this.crop = new PictureCrop(options.column, options.pictures, (key, id, fields) => {
      this.write(() => ({ strokes: [], ids: this.updateItems(key, new Map([[id, fields]])) }))
      this.inkChanged(key)
      if (this.selection) this.show(this.selection)
    })
    this.overlay = new LassoOverlay(
      {
        grab: (event) => this.grab(event),
        drag: (event) => this.move([event]),
        drop: (event) => this.end(event),
        abort: () => this.cancel(),
        color: (hex) => this.recolor(hex),
        duplicate: () => this.duplicate(),
        remove: () => this.remove(),
        screenshot: () => this.screenshot(),
        crop: () => {
          const selection = this.selection
          const item = selection?.items[0]
          if (selection && selection.strokes.length === 0 && selection.items.length === 1 && item && isPicture(item)) this.crop.open(this.overlay.element, selection.key, item)
        },
      },
      () => this.options.covered(),
    )
  }

  get hasSelection(): boolean {
    return this.selection !== null
  }

  get active(): boolean {
    return this.gesture !== null
  }

  // ---- Pointer ---------------------------------------------------------------

  // A pen or mouse press with the lasso tool. Returns false when it starts
  // nothing (a press outside any page).
  start(event: PointerEvent): boolean {
    const selection = this.selection
    if (selection && holdsInk(selection)) {
      const hit = this.hit(selection, event)
      if (hit) {
        this.begin(selection, hit, event)
        return true
      }
    }
    this.clear()
    const point = this.options.column.pagePoint(event.clientX, event.clientY)
    if (!point?.inside) return false
    const accent = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim()
    this.gesture = { kind: "loop", key: point.key, index: point.index, points: [point.x, point.y], color: accent || "#1f4fbf" }
    this.options.repaint()
    return true
  }

  move(events: PointerEvent[]): void {
    const gesture = this.gesture
    if (!gesture) return
    const last = events[events.length - 1]
    if (!last) return
    if (gesture.kind === "loop") {
      const scale = this.options.column.layout.scale
      for (const e of events) {
        const point = this.options.column.pagePoint(e.clientX, e.clientY, gesture.index)
        if (!point) continue
        const n = gesture.points.length
        if (Math.hypot(point.x - (gesture.points[n - 2] as number), point.y - (gesture.points[n - 1] as number)) * scale >= LOOP_STEP_PX) gesture.points.push(point.x, point.y)
      }
      this.options.repaint()
      return
    }
    const selection = this.selection
    const page = selection ? this.pageOf(selection.key) : null
    if (!selection || !page) return
    const point = this.options.column.pagePoint(last.clientX, last.clientY, page.index)
    if (!point) return
    const size = { width: page.entry.width, height: page.entry.height }
    // WHY the corner follows the distance of the pointer: the screen shows the padded box (MIN_BOX_PX).
    gesture.transform = gesture.kind === "move" ? moveTransform(selection.box, point.x - gesture.origin.x, point.y - gesture.origin.y, size) : resizeTransform(selection.box, gesture.corner, cornerTarget(selection.box, gesture.corner, gesture.start, point), size)
    this.place()
    this.options.repaint()
  }

  // `event` is null when the browser lost the pointer capture.
  end(event: PointerEvent | null): void {
    const gesture = this.gesture
    if (!gesture) return
    if (gesture.kind === "loop") {
      if (event) this.move([event])
      this.gesture = null
      this.finishLoop(gesture)
      this.options.repaint()
      return
    }
    const selection = this.selection
    this.gesture = null
    this.release(selection)
    if (selection && !isIdentity(gesture.transform)) this.apply(selection, gesture.transform)
    this.place()
    this.options.repaint()
  }

  // The browser cancelled the pointer. A drag then changes nothing.
  cancel(): void {
    if (!this.gesture) return
    const selection = this.selection
    this.gesture = null
    this.release(selection)
    this.place()
    this.options.repaint()
  }

  // ---- Selection ----------------------------------------------------------------

  clear(): void {
    this.crop.cancel()
    if (this.gesture && this.gesture.kind !== "loop") this.release(this.selection)
    this.gesture = null
    this.selection = null
    this.overlay.hide()
    this.options.repaint()
  }

  private finishLoop(loop: Extract<Gesture, { kind: "loop" }>): void {
    const scale = this.options.column.layout.scale
    if (loopLength(loop.points) * scale < MIN_LOOP_LENGTH) {
      const picture = this.options.ink.items.list(loop.key).filter(isPicture).reverse().find((item) => hitItem(item, loop.points[0] as number, loop.points[1] as number, 0))
      if (picture) this.select({ key: loop.key, strokes: [], items: [picture], box: itemBox(picture) })
      return
    }
    const strokes = selectStrokes(this.options.ink.strokes(loop.key), loop.points)
    const items = selectItems(this.options.ink.items.list(loop.key), loop.points)
    if (strokes.length + items.length > 0) {
      this.select({ key: loop.key, strokes, items, box: boundsOf(strokes, items) as Box })
      return
    }
    // A loop with no ink: the box of the loop holds the Screenshot only.
    const page = this.pageOf(loop.key)
    if (!page) return
    const box = pointBounds(loop.points, 0)
    if ((box.maxX - box.minX) * scale < MIN_AREA_PX || (box.maxY - box.minY) * scale < MIN_AREA_PX) return
    this.select({ key: loop.key, strokes: [], items: [], box })
  }

  private select(selection: Selection): void {
    this.selection = selection
    this.show(selection)
  }

  private show(selection: Selection): void {
    this.overlay.show(this.rectOf(selection.key, this.padded(selection, selection.box)) ?? { left: 0, top: 0, width: 0, height: 0 }, { inkSelected: holdsInk(selection), count: selection.strokes.length + selection.items.length, colors: this.colors(selection), picture: selection.strokes.length === 0 && selection.items.length === 1 && selection.items[0]?.kind === "pic", canColor: selection.strokes.length > 0 || selection.items.some((item) => item.kind === "text" || item.kind === "hl") })
    this.place()
  }

  // The pinned colors of the tool of the selection. WHY: ink of the
  // highlighter and text highlights only get the highlighter colors.
  private colors(selection: Selection): string[] {
    const lit = selection.strokes.filter((stroke) => stroke.tool === "highlighter").length + selection.items.filter((item) => item.kind === "hl").length
    const highlighter = lit > 0 && lit === selection.strokes.length + selection.items.length
    return this.options.pins.pins(highlighter ? "highlighter" : "pen")
  }

  // The ink changed on page `key`, from this device or from another one.
  inkChanged(key: string): void {
    const selection = this.selection
    if (this.writing || !selection || selection.key !== key || !holdsInk(selection)) return
    const alive = new Set(this.options.ink.strokes(key).map((stroke) => stroke.id))
    const kept = selection.strokes.filter((stroke) => alive.has(stroke.id))
    // WHY a new read: another device can move an item or edit a text box.
    const items = selection.items.map((item) => this.options.ink.items.get(key, item.id)).filter((item): item is PageItem => item !== null)
    if (kept.length === selection.strokes.length && items.length === selection.items.length && items.every((item, index) => sameItem(item, selection.items[index] as PageItem))) return
    this.crop.cancel()
    if (kept.length + items.length === 0) return this.clear()
    selection.strokes = kept
    selection.items = items
    selection.box = boundsOf(kept, items) as Box
    this.place()
    this.options.repaint()
  }

  // The page list or the layout changed.
  pagesChanged(): void {
    const selection = this.selection
    if (selection && this.options.column.indexOfKey(selection.key) < 0) return this.clear()
    this.reposition()
  }

  // The view scrolled or zoomed. One frame draws the box at its new place.
  reposition(): void {
    if (!this.selection || this.frame) return
    this.frame = requestAnimationFrame(() => {
      this.frame = 0
      this.place()
    })
  }

  destroy(): void {
    this.crop.cancel()
    cancelAnimationFrame(this.frame)
    this.release(this.selection)
  }

  // ---- Geometry -------------------------------------------------------------------

  private pageOf(key: string) {
    const index = this.options.column.indexOfKey(key)
    const rect = this.options.column.layout.pages[index]
    const entry = this.options.column.surfaceAt(index)?.entry
    return rect && entry ? { index, rect, entry } : null
  }

  // A point of the unrotated page, in CSS pixels of the stage.
  private stagePoint(key: string, p: { x: number; y: number }): { x: number; y: number } | null {
    const page = this.pageOf(key)
    if (!page) return null
    const shown = rotatePoint(page.entry.rotation, { width: page.entry.width, height: page.entry.height }, p)
    const { scale } = this.options.column.layout
    const scroller = this.options.column.scroller
    return { x: page.rect.x + shown.x * scale - scroller.scrollLeft, y: page.rect.y + shown.y * scale - scroller.scrollTop }
  }

  private rectOf(key: string, box: Box): ScreenRect | null {
    const corners = CORNERS.map((corner) => this.stagePoint(key, cornerPoint(box, corner)))
    if (corners.some((c) => c === null)) return null
    const xs = corners.map((c) => (c as { x: number }).x)
    const ys = corners.map((c) => (c as { y: number }).y)
    const left = Math.min(...xs)
    const top = Math.min(...ys)
    return { left, top, width: Math.max(...xs) - left, height: Math.max(...ys) - top }
  }

  // The box that the screen draws: the real box, at least MIN_BOX_PX each way.
  // A selection with no ink is the area of a Screenshot and keeps its size.
  private padded(selection: Selection, box: Box): Box {
    return holdsInk(selection) ? padBox(box, MIN_BOX_PX / this.options.column.layout.scale) : box
  }

  // The box as it shows now, with the drag applied.
  private shownBox(selection: Selection): Box {
    const gesture = this.gesture
    return gesture && gesture.kind !== "loop" ? transformBox(selection.box, gesture.transform) : selection.box
  }

  private place(): void {
    this.crop.place()
    const selection = this.selection
    if (!selection) return
    const rect = this.rectOf(selection.key, this.padded(selection, this.shownBox(selection)))
    if (rect) this.overlay.place(rect)
    if (this.gesture && this.gesture.kind !== "loop") {
      const index = this.options.column.indexOfKey(selection.key)
      const t = this.gesture.transform
      this.options.column.surfaceAt(index)?.setPicturePreview(selection.items.filter(isPicture).map((item) => transformedItem(item, t)).filter(isPicture))
    }
  }

  // The corner or the inside of the box that the press touches.
  private hit(selection: Selection, event: PointerEvent): { kind: "move" } | { kind: "resize"; corner: Corner } | null {
    const stage = this.options.column.scroller.getBoundingClientRect()
    const x = event.clientX - stage.left
    const y = event.clientY - stage.top
    const shown = this.padded(selection, selection.box)
    const rect = this.rectOf(selection.key, shown)
    if (!rect) return null
    // WHY a smaller reach on a small box: the corners must leave room to grab
    // the inside, or a small selection could never move.
    const reach = Math.min(HANDLE_REACH, Math.min(rect.width, rect.height) / 3)
    for (const corner of CORNERS) {
      const at = this.stagePoint(selection.key, cornerPoint(shown, corner))
      if (at && Math.hypot(at.x - x, at.y - y) <= reach) return { kind: "resize", corner }
    }
    if (x >= rect.left && x <= rect.left + rect.width && y >= rect.top && y <= rect.top + rect.height) return { kind: "move" }
    return null
  }

  private begin(selection: Selection, hit: { kind: "move" } | { kind: "resize"; corner: Corner }, event: PointerEvent): void {
    const page = this.pageOf(selection.key)
    const point = page ? this.options.column.pagePoint(event.clientX, event.clientY, page.index) : null
    // The strokes and items show on the live canvas now. The page canvas hides them.
    this.options.column.surfaceAt(page?.index ?? -1)?.setHidden(new Set([...selection.strokes.map((stroke) => stroke.id), ...selection.items.map((item) => item.id)]))
    this.gesture = hit.kind === "move" ? { kind: "move", origin: { x: point?.x ?? 0, y: point?.y ?? 0 }, transform: NO_TRANSFORM } : { kind: "resize", corner: hit.corner, start: { x: point?.x ?? 0, y: point?.y ?? 0 }, transform: NO_TRANSFORM }
    this.options.repaint()
  }

  // A press on the move handle. Returns false when it starts nothing.
  // WHY the same gesture as a drag inside the box: one rule for the move.
  private grab(event: PointerEvent): boolean {
    const selection = this.selection
    if (!selection || !holdsInk(selection) || this.gesture) return false
    this.begin(selection, { kind: "move" }, event)
    return true
  }

  // The page canvas shows the strokes again.
  private release(selection: Selection | null): void {
    if (!selection) return
    const index = this.options.column.indexOfKey(selection.key)
    this.options.column.surfaceAt(index)?.setPicturePreview([])
    this.options.column.surfaceAt(index)?.setHidden(null)
  }

  // ---- Live canvas ---------------------------------------------------------------

  // Draws the loop or the strokes in motion. `onPage` sets the transform of the
  // page (page units) and calls `draw`.
  paint(onPage: (key: string, draw: (ctx: CanvasRenderingContext2D) => void, layer?: "pen" | "highlight") => void): void {
    const gesture = this.gesture
    if (!gesture) return
    const scale = this.options.column.layout.scale
    if (gesture.kind === "loop") {
      onPage(gesture.key, (ctx) => {
        ctx.beginPath()
        for (let i = 0; i + 1 < gesture.points.length; i += 2) {
          if (i === 0) ctx.moveTo(gesture.points[0] as number, gesture.points[1] as number)
          else ctx.lineTo(gesture.points[i] as number, gesture.points[i + 1] as number)
        }
        ctx.closePath()
        ctx.globalAlpha = 0.08
        ctx.fillStyle = gesture.color
        ctx.fill()
        ctx.globalAlpha = 1
        ctx.strokeStyle = gesture.color
        ctx.lineWidth = 2 / scale
        ctx.setLineDash([6 / scale, 4 / scale])
        ctx.stroke()
        ctx.setLineDash([])
      })
      return
    }
    const selection = this.selection
    if (!selection) return
    const t = gesture.transform
    // WHY two layers: a highlight multiplies onto the PDF, a pen stroke does not.
    for (const layer of ["highlight", "pen"] as const) {
      const strokes = selection.strokes.filter((stroke) => (stroke.tool === "highlighter") === (layer === "highlight"))
       const items = selection.items.filter((item) => item.kind !== "pic" && (item.kind === "hl") === (layer === "highlight"))
      if (strokes.length + items.length === 0) continue
      onPage(
        selection.key,
        (ctx) => {
          // p' = anchor + (p - anchor) * scale + move, as one canvas transform.
          // WHY the items by their new fields: a font size keeps its range.
          ctx.transform(1, 0, 0, 1, t.dx, t.dy)
          for (const stroke of strokes) {
            ctx.save()
            ctx.transform(t.scale, 0, 0, t.scale, t.anchorX * (1 - t.scale), t.anchorY * (1 - t.scale))
            paintSaved(ctx, stroke)
            ctx.restore()
          }
          const moved = items.map((item) => transformedItem(item, { ...t, dx: 0, dy: 0 }))
          if (layer === "highlight") paintTextHighlights(ctx, moved)
          else {
            paintTextBoxes(ctx, moved)
            paintNoteGlyphs(ctx, moved)
          }
        },
        layer,
      )
    }
  }

  // ---- Actions -------------------------------------------------------------------

  // One action: one Yjs transaction, one undo step of this device.
  private write(run: () => Next): Next {
    const ink = this.options.ink
    ink.endStep()
    this.writing = true
    let result: Next
    try {
      result = run()
    } finally {
      this.writing = false
    }
    ink.endStep()
    this.options.changed()
    return result
  }

  private apply(selection: Selection, transform: Transform): void {
    const changes = new Map<string, StrokeItem | null>(selection.strokes.map((stroke) => [stroke.id, transformStroke(stroke, transform)]))
    const moved = new Map<string, ItemFields | null>(selection.items.map((item) => [item.id, transformedFields(item, transform)]))
    const next = this.write(() => ({ strokes: this.options.ink.replaceStrokes(selection.key, changes), ids: this.updateItems(selection.key, moved) }))
    this.keep(selection, next)
  }

  // Changes the items. Returns the ids of the items that are still there.
  private updateItems(key: string, changes: ReadonlyMap<string, ItemFields | null>): string[] {
    this.options.ink.items.update(key, changes)
    return [...changes.keys()].filter((id) => this.options.ink.items.get(key, id) !== null)
  }

  private recolor(hex: string): void {
    const selection = this.selection
    if (!selection) return
    const changes = new Map<string, StrokeItem | null>()
    for (const stroke of selection.strokes) if (stroke.color !== hex) changes.set(stroke.id, strokeCopy(stroke, { color: hex }))
    // A comment has no color.
    const colored = new Map<string, ItemFields | null>()
    for (const item of selection.items) if ((item.kind === "text" || item.kind === "hl") && item.color !== hex) colored.set(item.id, { color: hex })
    if (changes.size + colored.size === 0) return
    const next = this.write(() => ({
      strokes: changes.size > 0 ? this.options.ink.replaceStrokes(selection.key, changes) : selection.strokes,
      ids: this.updateItems(selection.key, new Map(selection.items.map((item) => [item.id, colored.get(item.id) ?? {}]))),
    }))
    this.keep(selection, next)
  }

  private duplicate(): void {
    const selection = this.selection
    const page = selection ? this.pageOf(selection.key) : null
    if (!selection || !page) return
    const transform = copyTransform(selection.box, { width: page.entry.width, height: page.entry.height })
    const copies = selection.strokes.map((stroke) => transformStroke(stroke, transform))
    const itemCopies = selection.items.map((item) => transformedItem(item, transform))
    const next = this.write(() => {
      this.options.ink.addStrokes(selection.key, copies)
      return { strokes: copies, ids: this.options.ink.items.addCopies(selection.key, itemCopies) }
    })
    this.keep(selection, next)
  }

  private remove(): void {
    const selection = this.selection
    if (!selection) return
    const changes = new Map<string, StrokeItem | null>(selection.strokes.map((stroke) => [stroke.id, null]))
    const gone = new Map<string, ItemFields | null>(selection.items.map((item) => [item.id, null]))
    this.write(() => ({ strokes: this.options.ink.replaceStrokes(selection.key, changes), ids: this.updateItems(selection.key, gone) }))
    this.clear()
  }

  private screenshot(): void {
    const selection = this.selection
    if (!selection) return
    this.options.screenshot({ key: selection.key, box: selection.box, ink: holdsInk(selection) })
  }

  // The new strokes and items are the selection now.
  private keep(selection: Selection, next: Next): void {
    const items = next.ids.map((id) => this.options.ink.items.get(selection.key, id)).filter((item): item is PageItem => item !== null)
    if (next.strokes.length + items.length === 0) return this.clear()
    selection.strokes = next.strokes
    selection.items = items
    selection.box = boundsOf(next.strokes, items) as Box
    this.show(selection)
  }
}
