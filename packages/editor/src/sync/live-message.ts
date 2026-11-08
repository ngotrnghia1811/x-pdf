import type { FlatPoints } from "../ink/point-codec"
import { POINT_STEP } from "../ink/point-codec"
import { readShape, type InkTool, type ShapeKind } from "../ink/stroke-model"

// The live stroke on the wire: the field "live" of the awareness state of a
// device in an ink room (Q-A 1.5, Q-A 2.4).
//
// WHY awareness: the hub passes it on to the other devices and never stores
// it. The live stroke never enters the Yjs document.
//
// WHY only the new points: a message goes out once per animation frame.
// `n` is the number of points that the stroke had before `pts`, so a
// receiver adds each point once.
//
// Hold to shape (unit 2.2) replaces the points of the stroke with a clean
// shape. The message then holds all the points of the shape, `reset` is true,
// and `shape` names the kind. WHY the whole shape each time: awareness keeps
// only the last state, so a message with `reset` can be skipped by a device.
// The next message then makes the same shape again.
// WHY optional fields: a device with an older build ignores them and draws the
// points as a normal stroke.

export interface LiveMessage {
  id: string // the id of the saved stroke at pen up
  // The key of the page array (pages/page-id.ts), for example "page-3".
  // WHY the key and not a page number: an added page has no number, and two
  // devices can show the pages in another order for a moment (unit 1.5).
  page: string
  tool: InkTool
  color: string
  width: number
  n: number
  pts: FlatPoints
  shape?: ShapeKind
  reset?: boolean
}

const round = (value: number): number => Math.round(value / POINT_STEP) * POINT_STEP

export function liveMessage(stroke: { id: string; page: string; tool: InkTool; color: string; width: number }, n: number, pts: FlatPoints, shape?: ShapeKind): LiveMessage {
  const message: LiveMessage = { id: stroke.id, page: stroke.page, tool: stroke.tool, color: stroke.color, width: stroke.width, n, pts: pts.map((v) => Number(round(v).toFixed(2))) }
  if (shape) {
    message.shape = shape
    message.reset = true
  }
  return message
}

// The live message in an awareness state, or null.
// WHY the checks: a device with another version of x-pdf can send another shape.
export function readLiveMessage(state: unknown): LiveMessage | null {
  if (typeof state !== "object" || state === null) return null
  const m = (state as { live?: unknown }).live
  if (typeof m !== "object" || m === null) return null
  const v = m as Partial<LiveMessage>
  if (typeof v.id !== "string" || typeof v.color !== "string") return null
  if (v.tool !== "pen" && v.tool !== "highlighter") return null
  // WHY a number is also valid: x-pdf before unit 1.5 sends the page number.
  // The number N is the key "page-N".
  const rawPage: unknown = v.page
  const page = typeof rawPage === "number" && Number.isInteger(rawPage) && rawPage >= 1 ? `page-${rawPage}` : rawPage
  if (typeof page !== "string" || !/^page-[0-9a-z]+$/.test(page)) return null
  if (typeof v.width !== "number" || !(v.width > 0)) return null
  if (!Number.isInteger(v.n) || (v.n as number) < 0) return null
  if (!Array.isArray(v.pts) || v.pts.length % 2 !== 0 || !v.pts.every((p) => typeof p === "number" && Number.isFinite(p))) return null
  // WHY a clean copy of the two optional fields: an unknown word is no shape.
  const shape = readShape(v.shape)
  const message: LiveMessage = { ...(v as LiveMessage), page }
  delete message.shape
  delete message.reset
  if (shape && v.reset === true) {
    message.shape = shape
    message.reset = true
  }
  return message
}

export interface RemoteLiveStroke {
  client: number
  id: string
  page: string
  tool: InkTool
  color: string
  width: number
  points: FlatPoints
  shape?: ShapeKind
}

// The live strokes of the other devices, as pure state.
// A live stroke goes away when its message turns null, when the saved stroke
// arrives, when its device leaves, or after `maxAgeMs` with no message.
export class RemoteLiveStrokes {
  private readonly strokes = new Map<number, { stroke: RemoteLiveStroke; at: number }>()

  constructor(private readonly maxAgeMs = 2000) {}

  // Returns true when the strokes to draw changed.
  apply(client: number, message: LiveMessage | null, now: number): boolean {
    if (!message) return this.remove(client)
    const current = this.strokes.get(client)
    if (current && current.stroke.id === message.id) {
      current.at = now
      // Hold to grow changes the width while the pen rests (unit 3.1).
      const widthChanged = current.stroke.width !== message.width
      current.stroke.width = message.width
      if (message.reset && message.shape) {
        // The shape replaces all the points. The same message again changes nothing.
        const same = current.stroke.shape === message.shape && current.stroke.points.length === message.pts.length && current.stroke.points.every((v, i) => v === message.pts[i])
        if (same) return widthChanged
        current.stroke.points = message.pts.slice()
        current.stroke.shape = message.shape
        return true
      }
      const have = current.stroke.points.length / 2
      if (message.pts.length === 0 || message.n + message.pts.length / 2 <= have) return widthChanged
      // WHY the cut: a message can repeat points that the receiver has.
      current.stroke.points.length = Math.min(have, message.n) * 2
      current.stroke.points.push(...message.pts)
      return true
    }
    const fresh: RemoteLiveStroke = { client, id: message.id, page: message.page, tool: message.tool, color: message.color, width: message.width, points: message.pts.slice() }
    if (message.reset && message.shape) fresh.shape = message.shape
    this.strokes.set(client, { stroke: fresh, at: now })
    return true
  }

  remove(client: number): boolean {
    return this.strokes.delete(client)
  }

  // Removes the live strokes whose saved stroke is in the document now.
  removeSaved(isSaved: (stroke: RemoteLiveStroke) => boolean): boolean {
    let changed = false
    for (const [client, entry] of this.strokes) {
      if (isSaved(entry.stroke)) changed = this.strokes.delete(client) || changed
    }
    return changed
  }

  expire(now: number): boolean {
    let changed = false
    for (const [client, entry] of this.strokes) {
      if (now - entry.at > this.maxAgeMs) changed = this.strokes.delete(client) || changed
    }
    return changed
  }

  list(): RemoteLiveStroke[] {
    return [...this.strokes.values()].map((entry) => entry.stroke)
  }

  get size(): number {
    return this.strokes.size
  }
}
