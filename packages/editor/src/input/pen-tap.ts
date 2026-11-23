// The pen tap on a bar button (unit 4.11, Q-A 2:10.2 lines 1 to 3). Pure code.
//
// WHY: the user wrote "pen can drag the floating toolbar, but I also want it able to
// click the button on the toolbar" (Q-A 2:9.1). Inference, not verified on the iPad: after
// a tap of this stylus, iOS may send no click. So the button runs at pen up. A click that
// comes later from the same tap is dropped, so the button never runs twice.
//
// The guard knows nothing of the DOM. The host gives it a key for the button, the point
// and the time of each event.

// A tap is short. WHY 450 and not 500: a pen hold of 500 ms on a pin removes the pin
// (LONG_PRESS_MS in list-drag.ts). A hold is no tap.
export const PEN_TAP_MAX_MS = 450
// The tip of a pen can slip a little on glass.
export const PEN_TAP_MAX_MOVE_PX = 12
// How long after a tap its click can still come. iOS sends it within a few ms, if at all.
export const CLICK_DROP_MS = 800
// A button that a tap removes (a menu line) leaves the click to the element below it.
// So a click near the tap point is dropped too.
export const CLICK_DROP_PX = 24

interface Press<K> {
  key: K
  x: number
  y: number
  time: number
}

interface Done<K> {
  key: K
  x: number
  y: number
  until: number
}

export class PenTapGuard<K> {
  private readonly presses = new Map<number, Press<K>>()
  private done: Done<K> | null = null

  // A pen contact starts. `key` is the button that it hit, or null when it hit none.
  down(id: number, key: K | null, x: number, y: number, time: number): void {
    if (key === null) this.presses.delete(id)
    else this.presses.set(id, { key, x, y, time })
  }

  // The contact is gone with no tap (pointercancel).
  cancel(id: number): void {
    this.presses.delete(id)
  }

  // The contact ends. True when it was a tap: the host runs the button now.
  up(id: number, key: K | null, x: number, y: number, time: number): boolean {
    const press = this.presses.get(id)
    this.presses.delete(id)
    if (!press || key === null || press.key !== key) return false
    if (time - press.time > PEN_TAP_MAX_MS || Math.hypot(x - press.x, y - press.y) > PEN_TAP_MAX_MOVE_PX) return false
    this.done = { key, x, y, until: time + CLICK_DROP_MS }
    return true
  }

  // A click arrives. "drop" when it belongs to a tap that already ran. A tap is dropped once.
  click(key: K | null, x: number, y: number, time: number): "run" | "drop" {
    const done = this.done
    if (!done) return "run"
    if (time > done.until) {
      this.done = null
      return "run"
    }
    if (key === done.key || Math.hypot(x - done.x, y - done.y) <= CLICK_DROP_PX) {
      this.done = null
      return "drop"
    }
    return "run"
  }
}

export interface ButtonFacts {
  // The data-action, data-tool or data-item of the button, or "".
  action: string
  tool: string
  item: string
  // The class names of the button.
  className: string
}

// The name in the log line. It never holds the label of a menu line, because a label can
// hold a file name.
export function buttonName(facts: ButtonFacts): string {
  if (facts.action) return facts.action
  if (facts.tool) return `tool-${facts.tool}`
  if (facts.item) return `item-${facts.item}`
  const first = facts.className.split(/\s+/).find((name) => name !== "bar-button" && name !== "")
  return first ?? "button"
}

// One line of the hub log for a pen tap on a bar (Q-A 2:10.2 line 3). `clicked` is true when
// a click of the same tap came after the pen up.
export function penTapLine(bar: string, name: string, clicked: boolean): string {
  return `${bar} ${name} click=${clicked ? "yes" : "no"}`
}
