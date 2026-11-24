import type { FlatPoints } from "./point-codec"
import type { InkTool, ShapeKind } from "./stroke-model"

// The stroke in progress (the live stroke).
//
// WHY a module of its own: the hub sends the live stroke to the other screen
// while the user draws (Q-A 1.5). That code (sync/live-share.ts) listens
// here, with the events: start, points, reset, end and cancel.

export interface LiveStrokeStart {
  id: string // the id of the saved stroke, so another device can match it
  page: string // the key of the page array, for example "page-3"
  tool: InkTool
  color: string
  width: number
}

export interface LiveStrokeListener {
  start(info: LiveStrokeStart): void
  points(added: FlatPoints): void
  // Hold to shape replaced all the points with a clean shape (unit 2.2). A resize after
  // the snap calls it again with the new points (unit 4.12).
  reset(points: FlatPoints, shape: ShapeKind): void
  // Hold to grow changed the width of the stroke in progress (unit 3.1).
  width?(width: number): void
  end(): void
  cancel(): void
}

export class LiveStroke {
  info: LiveStrokeStart | null = null
  readonly points: FlatPoints = []
  // The clean shape after hold to shape, else null. The stroke then takes no
  // more points. Only reshape() changes its points (unit 4.12).
  shape: ShapeKind | null = null
  private readonly listeners = new Set<LiveStrokeListener>()

  listen(listener: LiveStrokeListener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  get active(): boolean {
    return this.info !== null
  }

  start(info: LiveStrokeStart): void {
    this.info = info
    this.points.length = 0
    this.shape = null
    for (const l of this.listeners) l.start(info)
  }

  add(added: FlatPoints): void {
    // WHY: a shape is final. More pen movement before pen up does not change it.
    if (!this.info || added.length === 0 || this.shape) return
    // WHY: a pen that rests gives the same point again. It adds nothing.
    const fresh: FlatPoints = []
    for (let i = 0; i + 1 < added.length; i += 2) {
      // WHY: saved points use 0.01 units. Live points must have the same geometry.
      const x = Math.round((added[i] as number) * 100) / 100
      const y = Math.round((added[i + 1] as number) * 100) / 100
      const lastX = fresh.length > 0 ? fresh[fresh.length - 2] : this.points[this.points.length - 2]
      const lastY = fresh.length > 0 ? fresh[fresh.length - 1] : this.points[this.points.length - 1]
      if (x === lastX && y === lastY) continue
      fresh.push(x, y)
    }
    if (fresh.length === 0) return
    this.points.push(...fresh)
    for (const l of this.listeners) l.points(fresh)
  }

  // Hold to grow: the highlighter stroke in progress gets a new width. The
  // saved stroke has this one width from end to end.
  setWidth(width: number): void {
    if (!this.info || this.info.width === width) return
    this.info.width = width
    for (const l of this.listeners) l.width?.(width)
  }

  // Replaces the points with a clean shape.
  replace(points: FlatPoints, shape: ShapeKind): void {
    if (!this.info || this.shape) return
    this.points.length = 0
    this.points.push(...points)
    this.shape = shape
    for (const l of this.listeners) l.reset(points, shape)
  }

  // Resize after hold to shape (unit 4.12): the clean shape gets other points of the same
  // kind. The listeners get the same reset as at the snap, so the other screens show it live.
  reshape(points: FlatPoints): void {
    if (!this.info || !this.shape || points.length === 0) return
    this.points.length = 0
    this.points.push(...points)
    for (const l of this.listeners) l.reset(points, this.shape)
  }

  // Ends the stroke and returns it, or null when no stroke was in progress.
  end(): { info: LiveStrokeStart; points: FlatPoints; shape: ShapeKind | null } | null {
    const info = this.info
    if (!info) return null
    const points = this.points.slice()
    const shape = this.shape
    this.info = null
    this.points.length = 0
    this.shape = null
    for (const l of this.listeners) l.end()
    return { info, points, shape }
  }

  cancel(): void {
    if (!this.info) return
    this.info = null
    this.points.length = 0
    this.shape = null
    for (const l of this.listeners) l.cancel()
  }
}
