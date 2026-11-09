// Finds two-finger taps on the iPads: a double tap is undo, a triple tap is
// redo (Q-A 3.4). Pure code: the caller passes the time of each event.
//
// The rules come from packages/pen-test/src/analysis.ts, with the gap from
// Q-A 5.3 line 6:
// - A tap: all fingers go down and up within TAP_MAX_MS, and no finger moves
//   more than TAP_MAX_MOVE_PX.
// - A two-finger tap: at most and at least two fingers were down together.
// - The taps of one gesture: the next tap starts at most MULTI_TAP_GAP_MS
//   after the last finger of the tap before it went up.
//
// WHY undo at once (Q-A 18.6, Q-A 19.2 line 1): the user wants undo to show on
// the second tap, with no wait for a third tap. The second tap calls undo. A
// third tap in the same run first cancels that undo with one redo, then calls
// the real redo. So a triple tap still ends as one redo.
// - If the undo did nothing (an empty stack), the third tap calls one redo.
// - If the redo stack held only the item that the undo took, the second redo
//   finds nothing and does nothing. That is right.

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

export class TwoFingerTaps {
  private readonly down = new Map<number, Finger>()
  private gestureStart = 0
  private maxFingers = 0
  private spoiled = false
  // The two-finger taps in a row, and the time when the last one ended.
  private count = 0
  private lastEnd = 0
  // True when the undo of the second tap changed something.
  private undone = false

  // `onAction` returns true when the undo or the redo changed something.
  constructor(private readonly onAction: (action: TapAction) => boolean) {}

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
    const tap = !this.spoiled && this.maxFingers === 2 && time - this.gestureStart <= TAP_MAX_MS
    if (!tap) {
      // A scroll, a pinch or a slow touch: the run of taps before it stands.
      this.endRun()
      return
    }
    this.count += 1
    this.lastEnd = time
    if (this.count === 2) {
      this.undone = this.onAction("undo")
    } else if (this.count >= 3) {
      this.count = 0
      // Cancel the undo of the second tap, then do the real redo.
      if (this.undone) this.onAction("redo")
      this.undone = false
      this.onAction("redo")
    }
  }

  // A cancelled pointer (for example the system took the touch).
  pointerCancel(id: number): void {
    if (!this.down.delete(id)) return
    this.spoiled = true
    if (this.down.size === 0) this.endRun()
  }

  private endRun(): void {
    this.count = 0
    this.undone = false
  }
}
