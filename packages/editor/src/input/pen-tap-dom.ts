import { kindFromPointer } from "./contact-kind"
import { buttonName, CLICK_DROP_MS, PenTapGuard, penTapLine } from "./pen-tap"

// The DOM side of the pen tap (unit 4.11, Q-A 2:10.2). The rules are in pen-tap.ts.
//
// One set of listeners on the window serves the top bar, the floating bar and the
// popups of both (the color picker, the size popup and the menus). A stylus tap on a
// button runs the button at pen up. The click of the same tap is dropped.
//
// WHY the capture phase on the window: the floating bar stops its pointer events in the
// bubble phase, and the diagram tools listen on the document. The window sees the event
// first, so no part can swallow a pen tap.

// The parts that this rule serves, and the name of each in the hub log.
const BARS: ReadonlyArray<readonly [selector: string, name: string]> = [
  [".floating-toolbar", "floating-bar"],
  [".view-bar", "top-bar"],
  [".diagram-bar", "diagram-bar"],
  [".floating-size-popup", "size-popup"],
  [".color-picker", "color-picker"],
  [".menu", "menu"],
  // The sort button of the file list (unit 4.13, Q-A 2:17.3 line 1). Only this button: the rest of
  // the list bar keeps the click rule.
  [".sort-button", "list-sort"],
  // The round button and the buttons of the visual issue tool (Q-A 2:10.3 line 1).
  ["[data-x-pdf-visual-issue-exclude]", "issue-tool"],
]
// WHY the label: the "Any color" field of the picker is a label around a color input.
const BUTTON = "button, label.color-custom"

interface Hit {
  el: HTMLElement
  bar: string
}

function hitOf(target: EventTarget | null): Hit | null {
  if (!(target instanceof Element)) return null
  const el = target.closest<HTMLElement>(BUTTON)
  if (!el || (el instanceof HTMLButtonElement && el.disabled)) return null
  // The grip drags the bar. It has no tap.
  if (el.dataset["action"] === "floating-grip") return null
  const bar = BARS.find(([selector]) => el.closest(selector))
  return bar ? { el, bar: bar[1] } : null
}

export function installPenTap(log: (text: string) => void, root: Window = window): () => void {
  const guard = new PenTapGuard<HTMLElement>()
  // True while this code clicks a button itself, so its own click is not dropped.
  let running = false
  // The taps that wait for the word "a click came or not".
  const waiting = new Map<HTMLElement, { clicked: boolean }>()

  const isStylus = (event: PointerEvent): boolean =>
    kindFromPointer({ pointerType: event.pointerType, width: event.width, height: event.height, x: event.clientX, y: event.clientY, time: event.timeStamp }) === "stylus"

  const down = (event: Event): void => {
    const e = event as PointerEvent
    if (!isStylus(e)) return
    guard.down(e.pointerId, hitOf(e.target)?.el ?? null, e.clientX, e.clientY, e.timeStamp)
  }
  const up = (event: Event): void => {
    const e = event as PointerEvent
    if (!isStylus(e)) return
    const hit = hitOf(e.target)
    if (!guard.up(e.pointerId, hit?.el ?? null, e.clientX, e.clientY, e.timeStamp) || !hit) return
    const record = { clicked: false }
    waiting.set(hit.el, record)
    const name = buttonName({ action: hit.el.dataset["action"] ?? "", tool: hit.el.dataset["tool"] ?? "", item: hit.el.dataset["item"] ?? "", className: hit.el.className })
    // WHY one line for each tap: after the user's try, the hub log tells whether iOS sends a click.
    window.setTimeout(() => {
      if (waiting.get(hit.el) === record) waiting.delete(hit.el)
      log(penTapLine(hit.bar, name, record.clicked))
    }, CLICK_DROP_MS + 100)
    running = true
    try {
      hit.el.click()
    } finally {
      running = false
    }
  }
  const cancel = (event: Event): void => guard.cancel((event as PointerEvent).pointerId)
  const click = (event: Event): void => {
    if (running) return
    const e = event as MouseEvent
    const hit = hitOf(e.target)
    if (guard.click(hit?.el ?? null, e.clientX, e.clientY, e.timeStamp) === "run") return
    if (hit) {
      const record = waiting.get(hit.el)
      if (record) record.clicked = true
    } else {
      // The tap removed its button. The click goes to the element below it.
      for (const record of waiting.values()) record.clicked = true
    }
    e.stopImmediatePropagation()
    e.preventDefault()
  }

  root.addEventListener("pointerdown", down, true)
  root.addEventListener("pointerup", up, true)
  root.addEventListener("pointercancel", cancel, true)
  root.addEventListener("click", click, true)
  return () => {
    root.removeEventListener("pointerdown", down, true)
    root.removeEventListener("pointerup", up, true)
    root.removeEventListener("pointercancel", cancel, true)
    root.removeEventListener("click", click, true)
  }
}
