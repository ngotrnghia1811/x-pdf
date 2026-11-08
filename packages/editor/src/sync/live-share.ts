import type { Awareness } from "y-protocols/awareness"
import type * as Y from "yjs"
import type { InkDoc } from "../ink/ink-doc"
import type { LiveStroke, LiveStrokeListener, LiveStrokeStart } from "../ink/live-stroke"
import { RemoteLiveStrokes, liveMessage, readLiveMessage, type RemoteLiveStroke } from "./live-message"

// Shares the live stroke of the open PDF with the other devices (Q-A 1.5),
// and keeps the live strokes of the other devices for the view.
//
// - Send: at most one message per animation frame, with only the new points.
//   WHY: the drawing path of the iPad mini 5 must stay free of network work.
// - Send a short message each second while the pen rests, so the other
//   device does not take the stroke for lost (2 s with no message).
// - At pen up the field turns null after the stroke enters the document.
//   WHY a microtask: the view adds the saved stroke right after end(). The
//   other device then gets the saved stroke first, and never sees a gap.

const KEEP_ALIVE_MS = 1000

export class LiveShare implements LiveStrokeListener {
  private readonly remote = new RemoteLiveStrokes()
  private info: LiveStrokeStart | null = null
  private sent = 0
  private frame = 0
  private keepAlive: ReturnType<typeof setInterval> | null = null
  private expireTimer: ReturnType<typeof setInterval> | null = null
  private readonly unlisten: () => void

  constructor(
    private readonly awareness: Awareness,
    private readonly live: LiveStroke,
    private readonly ink: InkDoc,
    private readonly changed: () => void,
  ) {
    this.unlisten = live.listen(this)
    awareness.on("update", this.onAwareness)
    ink.doc.on("update", this.onInk)
  }

  // ---- Send ----

  start(info: LiveStrokeStart): void {
    this.info = info
    this.sent = 0
    this.schedule()
    if (this.keepAlive) clearInterval(this.keepAlive)
    this.keepAlive = setInterval(() => this.flush(), KEEP_ALIVE_MS)
  }

  points(): void {
    this.schedule()
  }

  // Hold to grow changed the width. The next message carries it.
  width(): void {
    this.schedule()
  }

  // Hold to shape replaced the points. flush() then sends the whole shape.
  reset(): void {
    this.sent = 0
    this.schedule()
  }

  end(): void {
    this.stopSending()
  }

  cancel(): void {
    this.stopSending()
  }

  private schedule(): void {
    if (this.frame) return
    this.frame = requestAnimationFrame(() => {
      this.frame = 0
      this.flush()
    })
  }

  private flush(): void {
    const info = this.info
    if (!info) return
    const points = this.live.points
    // WHY all points while a shape shows: see live-message.ts.
    const shape = this.live.shape ?? undefined
    const message = shape ? liveMessage(info, 0, points, shape) : liveMessage(info, this.sent / 2, points.slice(this.sent))
    this.sent = points.length
    this.awareness.setLocalStateField("live", message)
  }

  private stopSending(): void {
    this.info = null
    if (this.frame) cancelAnimationFrame(this.frame)
    this.frame = 0
    if (this.keepAlive) clearInterval(this.keepAlive)
    this.keepAlive = null
    queueMicrotask(() => {
      if (!this.info && this.awareness.getLocalState()?.["live"]) this.awareness.setLocalStateField("live", null)
    })
  }

  // ---- Receive ----

  strokes(): RemoteLiveStroke[] {
    return this.remote.list()
  }

  private readonly onAwareness = ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }): void => {
    const now = Date.now()
    let changed = false
    for (const client of added.concat(updated)) {
      if (client === this.awareness.clientID) continue
      const message = readLiveMessage(this.awareness.getStates().get(client))
      if (message && this.isSaved(message)) changed = this.remote.remove(client) || changed
      else changed = this.remote.apply(client, message, now) || changed
    }
    for (const client of removed) changed = this.remote.remove(client) || changed
    if (changed) this.changed()
    this.watchExpiry()
  }

  private readonly onInk = (_update: Uint8Array, _origin: unknown, _doc: Y.Doc): void => {
    if (this.remote.size === 0) return
    if (this.remote.removeSaved((stroke) => this.isSaved(stroke))) this.changed()
  }

  private isSaved(stroke: { id: string; page: string }): boolean {
    return this.ink.strokes(stroke.page).some((saved) => saved.id === stroke.id)
  }

  private watchExpiry(): void {
    if (this.remote.size === 0) {
      if (this.expireTimer) clearInterval(this.expireTimer)
      this.expireTimer = null
      return
    }
    if (this.expireTimer) return
    this.expireTimer = setInterval(() => {
      if (this.remote.expire(Date.now())) this.changed()
      this.watchExpiry()
    }, 500)
  }

  destroy(): void {
    this.unlisten()
    this.stopSending()
    this.awareness.off("update", this.onAwareness)
    this.ink.doc.off("update", this.onInk)
    if (this.expireTimer) clearInterval(this.expireTimer)
    this.expireTimer = null
  }
}
