import { Ink, PAGE_UNITS, type InkPoint } from "./ink"
import type { Recorder } from "./recorder"
import type { Settings } from "./types"

// Connects the events of the drawing area to the recorder and to the ink.
//
// Both paths always record. The setting "Input path" chooses which path draws.
// The two paths must not draw the same stroke twice.

export interface InputDeps {
  stage: HTMLElement // the area that gets the events
  sheet: HTMLElement // the PDF page, for the position of the ink
  recorder: Recorder
  ink: Ink
  getSettings(): Settings
  // Called after each event. The page draws on the next animation frame.
  requestFrame(): void
}

type Kind = "pen" | "other"

// A touch of the Touch Event API as WebKit gives it.
interface WebKitTouch {
  touchType?: string
}

export function attachInput(deps: InputDeps): void {
  const { stage, sheet, recorder, ink } = deps
  const downPointers = new Set<number>()

  // The setting "Draw with". In "Auto", the page draws with the pen only once
  // it has seen a pen. Before that it draws with anything, so a capacitive
  // stylus (seen as a finger) works too.
  const mayDraw = (kind: Kind): boolean => {
    const mode = deps.getSettings().drawWith
    if (mode === "both") return true
    if (mode === "pen") return kind === "pen"
    return recorder.penSeen ? kind === "pen" : true
  }

  const point = (clientX: number, clientY: number, pressure: number): InkPoint => {
    const rect = sheet.getBoundingClientRect()
    const unit = rect.width / PAGE_UNITS
    return { x: (clientX - rect.left) / unit, y: (clientY - rect.top) / unit, p: pressure }
  }

  // ---- Pointer Events -----------------------------------------------------

  // The coalesced events of a move are the points between two move events.
  // WebKit bug 316105: the list can hold the same sample twice. The page
  // counts the copies and does not draw them.
  const samplesOf = (e: PointerEvent): { points: PointerEvent[]; predicted: PointerEvent[]; co: number; pe: number; dup: number } => {
    const coalesced = typeof e.getCoalescedEvents === "function" ? e.getCoalescedEvents() : []
    const predicted = typeof e.getPredictedEvents === "function" ? e.getPredictedEvents() : []
    const seen = new Set<string>()
    const points: PointerEvent[] = []
    for (const c of coalesced) {
      const key = `${c.clientX},${c.clientY},${c.timeStamp}`
      if (seen.has(key)) continue
      seen.add(key)
      points.push(c)
    }
    return { points: points.length > 0 ? points : [e], predicted, co: coalesced.length, pe: predicted.length, dup: coalesced.length - points.length }
  }

  const pointerKey = (e: PointerEvent) => `p${e.pointerId}`

  stage.addEventListener("pointerdown", (e) => {
    downPointers.add(e.pointerId)
    recorder.pointer(e, "down")
    if (deps.getSettings().path === "pointer" && mayDraw(e.pointerType === "pen" ? "pen" : "other")) {
      ink.begin(pointerKey(e), point(e.clientX, e.clientY, e.pressure))
    }
    try {
      stage.setPointerCapture(e.pointerId)
    } catch {
      // A synthetic event (the browser check) has no active pointer to capture.
    }
    e.preventDefault()
    deps.requestFrame()
  })

  stage.addEventListener("pointermove", (e) => {
    // A pointer without a contact (a mouse that hovers) is not part of the test.
    if (!downPointers.has(e.pointerId)) return
    const s = samplesOf(e)
    recorder.pointer(e, "move", { co: s.co, pe: s.pe, dup: s.dup })
    if (ink.has(pointerKey(e))) {
      ink.extend(
        pointerKey(e),
        s.points.map((p) => point(p.clientX, p.clientY, p.pressure)),
        s.predicted.map((p) => point(p.clientX, p.clientY, p.pressure)),
      )
    }
    e.preventDefault()
    deps.requestFrame()
  })

  const pointerEnd = (ev: "up" | "cancel") => (e: PointerEvent) => {
    if (!downPointers.delete(e.pointerId)) return
    recorder.pointer(e, ev)
    ink.end(pointerKey(e))
    deps.requestFrame()
  }
  stage.addEventListener("pointerup", pointerEnd("up"))
  stage.addEventListener("pointercancel", pointerEnd("cancel"))

  // ---- Touch Events -------------------------------------------------------

  const touchKey = (t: Touch) => `t${t.identifier}`
  const touchKind = (t: Touch): Kind => ((t as unknown as WebKitTouch).touchType === "stylus" ? "pen" : "other")

  const touchHandler = (ev: "start" | "move" | "end" | "cancel") => (e: TouchEvent) => {
    for (const t of Array.from(e.changedTouches)) {
      recorder.touch(t, ev, e.touches.length, e.timeStamp)
      if (deps.getSettings().path !== "touch") continue
      if (ev === "start" && mayDraw(touchKind(t))) ink.begin(touchKey(t), point(t.clientX, t.clientY, t.force))
      else if (ev === "move" && ink.has(touchKey(t))) ink.extend(touchKey(t), [point(t.clientX, t.clientY, t.force)], [])
      else if (ev === "end" || ev === "cancel") ink.end(touchKey(t))
    }
    // No scroll, no zoom, no text selection, no mouse events after the touch.
    if (e.cancelable) e.preventDefault()
    deps.requestFrame()
  }
  const passiveOff = { passive: false }
  stage.addEventListener("touchstart", touchHandler("start"), passiveOff)
  stage.addEventListener("touchmove", touchHandler("move"), passiveOff)
  stage.addEventListener("touchend", touchHandler("end"), passiveOff)
  stage.addEventListener("touchcancel", touchHandler("cancel"), passiveOff)

  // ---- No default action of the browser ------------------------------------

  // Safari fires gesture events for a pinch. Without this, the page zooms.
  for (const name of ["gesturestart", "gesturechange", "gestureend", "contextmenu", "selectstart", "dragstart"]) {
    stage.addEventListener(name, (e) => e.preventDefault())
  }
}
