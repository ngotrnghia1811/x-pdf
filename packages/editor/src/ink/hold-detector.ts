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

export interface HoldClock {
  set(callback: () => void, ms: number): number
  clear(id: number): void
}

export const realClock: HoldClock = {
  set: (callback, ms) => globalThis.setTimeout(callback, ms) as unknown as number,
  clear: (id) => globalThis.clearTimeout(id),
}

export class HoldDetector {
  private timer: number | null = null
  private anchor: { x: number; y: number } | null = null

  constructor(
    private readonly onHold: () => void,
    private readonly clock: HoldClock = realClock,
    private readonly delayMs = HOLD_MS,
    private readonly slopPx = HOLD_SLOP_PX,
  ) {}

  // Call at pen down. The positions are screen px.
  start(x: number, y: number): void {
    this.anchor = { x, y }
    this.restart()
  }

  // Call at each pen move. It does nothing after the hold ended, or before start().
  move(x: number, y: number): void {
    const anchor = this.anchor
    if (!anchor) return
    if (Math.hypot(x - anchor.x, y - anchor.y) <= this.slopPx) return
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

  private restart(): void {
    if (this.timer !== null) this.clock.clear(this.timer)
    this.timer = this.clock.set(() => {
      this.timer = null
      this.anchor = null
      this.onHold()
    }, this.delayMs)
  }
}
