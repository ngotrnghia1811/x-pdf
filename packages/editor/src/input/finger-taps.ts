// WHY separate finger counts (Q-A 23.2): fast undo pairs must never become redo.
// Pure code. The host flushes the run after an idle gap for one log line.

export const TAP_MAX_MS = 300
export const TAP_MAX_MOVE_PX = 10
// WHY 450 and not 350: on the iPad mini 5, the 350 ms window split most
// triple taps into doubles (R32).
export const MULTI_TAP_GAP_MS = 450

export type TapAction = "undo" | "redo"

interface Finger {
  startX: number
  startY: number
  moved: boolean
}

export interface TapRun {
  fingers: number
  taps: number
  action: TapAction | "none"
}

export class FingerTaps {
  private readonly down = new Map<number, Finger>()
  private gestureStart = 0
  private maxFingers = 0
  private spoiled = false
  // The two-finger taps in a row, and the time when the last one ended.
  private count = 0
  private lastEnd = 0
  private fingers = 0

  // `onAction` returns true when the undo or the redo changed something.
  constructor(private readonly onAction: (action: TapAction) => boolean, private readonly onRun: (run: TapRun) => void = () => {}) {}

  pointerDown(id: number, x: number, y: number, time: number): void {
    if (this.down.size === 0) {
      // A new touch gesture. A gap that is too long ends the run of taps.
      if (this.count > 0 && time - this.lastEnd > MULTI_TAP_GAP_MS) this.endRun()
      this.gestureStart = time
      this.maxFingers = 0
      this.spoiled = false
    }
    this.down.set(id, { startX: x, startY: y, moved: false })
    this.maxFingers = Math.max(this.maxFingers, this.down.size)
  }

  pointerMove(id: number, x: number, y: number): void {
    const finger = this.down.get(id)
    if (finger && Math.hypot(x - finger.startX, y - finger.startY) > TAP_MAX_MOVE_PX) finger.moved = true
  }

  pointerUp(id: number, time: number): void {
    const finger = this.down.get(id)
    if (!finger) return
    if (finger.moved) this.spoiled = true
    this.down.delete(id)
    if (this.down.size > 0) return
    const tap = !this.spoiled && (this.maxFingers === 2 || this.maxFingers === 3) && time - this.gestureStart <= TAP_MAX_MS
    if (!tap) {
      // A scroll, a pinch or a slow touch: the run of taps before it stands.
      this.endRun()
      return
    }
    if (this.fingers !== this.maxFingers) this.endRun()
    this.fingers = this.maxFingers
    this.count += 1
    this.lastEnd = time
    if (this.count % 2 === 0) this.onAction(this.fingers === 2 ? "undo" : "redo")
  }

  // A cancelled pointer (for example the system took the touch).
  pointerCancel(id: number): void {
    if (!this.down.delete(id)) return
    this.spoiled = true
    if (this.down.size === 0) this.endRun()
  }

  flush(): void {
    if (this.down.size === 0) this.endRun()
  }

  private endRun(): void {
    if (this.count > 0) this.onRun({ fingers: this.fingers, taps: this.count, action: this.count >= 2 ? (this.fingers === 2 ? "undo" : "redo") : "none" })
    this.count = 0
    this.fingers = 0
  }
}
