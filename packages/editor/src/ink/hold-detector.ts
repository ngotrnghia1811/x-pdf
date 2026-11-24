// Finds the moment when the pen holds still at the end of a stroke (unit 2.2).
// Pure code: the caller gives the clock, so the unit tests run it with a fake.
//
// A timer runs from the place where the pen last moved. A move of more than
// HOLD_SLOP_PX from that place starts the timer again from the new place. When
// the timer ends, the pen held still, and the detector tells the caller once.
//
// WHY a slop: a stylus or a mouse hand never rests at one pixel.
// WHY one timer: the drawing path of the iPad mini 5 must stay free of new
// work. A move costs one distance and, now and then, one timer restart.

export const HOLD_MS = 500
export const HOLD_SLOP_PX = 4
// A move of more than the slop after a pause of at least this long is "a hold that the pen
// broke". WHY 300: the pen was nearly still, so the user meant a hold. Normal writing has
// no such pause inside a stroke, so it does not flood the log (Q-A 2:14.4 line 1).
export const HOLD_BREAK_MS = 300

export interface HoldClock {
  set(callback: () => void, ms: number): number
  clear(id: number): void
  // The time in ms. A clock without it never reports a break.
  time?(): number
}

export const realClock: HoldClock = {
  set: (callback, ms) => globalThis.setTimeout(callback, ms) as unknown as number,
  clear: (id) => globalThis.clearTimeout(id),
  time: () => globalThis.performance.now(),
}

// Tells the caller about a hold that the pen broke: how long the pen was still and how far it
// moved at the end.
export type HoldBreak = (pausedMs: number, movedPx: number) => void

export class HoldDetector {
  private timer: number | null = null
  private anchor: { x: number; y: number } | null = null
  private startedAt = 0
  private reported = false

  constructor(
    private readonly onHold: () => void,
    private readonly clock: HoldClock = realClock,
    private readonly delayMs = HOLD_MS,
    private readonly slopPx = HOLD_SLOP_PX,
    private readonly onBreak: HoldBreak | null = null,
  ) {}

  // Call at pen down. The positions are screen px.
  start(x: number, y: number): void {
    this.anchor = { x, y }
    this.reported = false
    this.restart()
  }

  // Call at each pen move. It does nothing after the hold ended, or before start().
  move(x: number, y: number): void {
    const anchor = this.anchor
    if (!anchor) return
    const moved = Math.hypot(x - anchor.x, y - anchor.y)
    if (moved <= this.slopPx) return
    this.reportBreak(moved)
    this.anchor = { x, y }
    this.restart()
  }

  // Call at pen up and at cancel.
  stop(): void {
    this.anchor = null
    if (this.timer !== null) this.clock.clear(this.timer)
    this.timer = null
  }

  get running(): boolean {
    return this.timer !== null
  }

  // Once for each stroke: the first break after a pause of HOLD_BREAK_MS or more. The timer
  // still runs here, so a pause that ended is not counted.
  private reportBreak(movedPx: number): void {
    if (this.reported || this.timer === null || !this.onBreak || !this.clock.time) return
    const paused = this.clock.time() - this.startedAt
    if (paused < HOLD_BREAK_MS) return
    this.reported = true
    this.onBreak(paused, movedPx)
  }

  private restart(): void {
    if (this.timer !== null) this.clock.clear(this.timer)
    this.startedAt = this.clock.time?.() ?? 0
    this.timer = this.clock.set(() => {
      this.timer = null
      this.anchor = null
      this.onHold()
    }, this.delayMs)
  }
}
