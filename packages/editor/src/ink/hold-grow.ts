// Hold to grow for the highlighter (Q-A 15.4). Pure code: the caller gives the
// time, so the unit tests run it with a fake clock.
//
// The user puts the pen down and holds it still. After GROW_AFTER_MS the width
// of the stroke grows from the slider width to the maximum in GROW_RAMP_MS. A
// move of more than GROW_SLOP_PX ends the growth and keeps the width that the
// stroke had at that moment. The whole stroke then has that one width. The
// slider never changes, so the next stroke starts with the slider width again.
//
// WHY only a hold at the start: a hold at the end of a stroke with length is
// hold to shape (hold-detector.ts). A hold at the start has no length, so the
// shape finder returns nothing for it, and the two never clash.
//
// WHY a slop: a stylus or a mouse hand never rests at one pixel.

// WHY 600 and 1000: the user found 1.5 s and 2 s too slow (Q-A 18.6, Q-A 19.2
// line 2). The rule "hold still, then move" stays (Q-A 16.2).
export const GROW_AFTER_MS = 600
export const GROW_RAMP_MS = 1000
export const GROW_SLOP_PX = 4

export type GrowPhase = "waiting" | "growing" | "ended"

export class HoldGrow {
  private ended = true
  private anchorX = 0
  private anchorY = 0
  private startedAt = 0
  private base = 0
  private max = 0
  private frozen = 0

  // Call at pen down with the slider width and the largest width. The time is in ms.
  start(x: number, y: number, now: number, base: number, max: number): void {
    this.ended = false
    this.anchorX = x
    this.anchorY = y
    this.startedAt = now
    this.base = base
    this.max = Math.max(base, max)
    this.frozen = base
  }

  // Call at each pen move. A move of more than the slop ends the growth.
  move(x: number, y: number, now: number): void {
    if (this.ended) return
    if (Math.hypot(x - this.anchorX, y - this.anchorY) <= GROW_SLOP_PX) return
    this.frozen = this.widthAt(now)
    this.ended = true
  }

  // Call at pen up and at cancel.
  stop(): void {
    this.ended = true
    this.frozen = this.base
  }

  phase(now: number): GrowPhase {
    if (this.ended) return "ended"
    return now - this.startedAt >= GROW_AFTER_MS ? "growing" : "waiting"
  }

  // The width of the stroke at `now`.
  widthAt(now: number): number {
    if (this.ended) return this.frozen
    const grown = now - this.startedAt - GROW_AFTER_MS
    if (grown <= 0) return this.base
    return this.base + (this.max - this.base) * Math.min(1, grown / GROW_RAMP_MS)
  }

  // True when the width reached the maximum. The caller can stop its frames.
  atMax(now: number): boolean {
    return !this.ended && now - this.startedAt >= GROW_AFTER_MS + GROW_RAMP_MS
  }
}
