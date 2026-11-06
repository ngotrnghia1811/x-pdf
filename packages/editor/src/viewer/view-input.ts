import { TAP_MAX_MOVE_PX, TwoFingerTaps } from "../input/two-finger-taps"

// Sorts the input of the PDF view (Q-A 5.3 lines 1 and 2):
// - pointerType "pen" draws or erases. It never scrolls.
// - pointerType "mouse" draws or erases with the left button.
// - pointerType "touch" never draws. One finger scrolls. Two fingers pinch
//   to zoom around their center. Two-finger taps are undo and redo.
// - While a pen or mouse stroke is down, touches do nothing. WHY: the palm
//   rests on the glass while the stylus writes.
// - A plain wheel scrolls (the browser does it). Ctrl+wheel (a trackpad pinch
//   in Chromium) and the gesture events of Safari on the Mac zoom.
// - Cmd+Z is undo, Cmd+Shift+Z is redo.
//
// WHY touch-action none and our own finger scroll: with native scroll, iOS
// Safari takes a finger that moves and sends pointercancel. The pinch, the
// tap count and the palm rule then lose their touches. With touch-action
// none, every touch reaches this code, and the stylus never scrolls the page.
// The cost is a scroll that this code makes, with its own inertia.

export interface ViewInputHost {
  readonly scroller: HTMLElement
  drawStart(event: PointerEvent): boolean
  drawMove(points: PointerEvent[], predicted: PointerEvent[]): void
  drawEnd(event: PointerEvent): void
  drawCancel(): void
  zoom(): number
  zoomTo(zoom: number, clientX: number, clientY: number): void
  zoomEnd(): void
  undo(): void
  redo(): void
}

interface TouchPoint {
  x: number
  y: number
  startX: number
  startY: number
}

const INERTIA_FRICTION = 0.95 // per frame of 16 ms
const INERTIA_MIN_SPEED = 0.02 // px per ms

export class ViewInput {
  private drawPointer: number | null = null
  private readonly touches = new Map<number, TouchPoint>()
  private mode: "none" | "pending" | "scroll" | "pinch" = "none"
  private pinch: { distance: number; zoom: number; cx: number; cy: number } | null = null
  private velocity = { x: 0, y: 0, time: 0 }
  private inertiaFrame = 0
  private tapTimer = 0
  private gestureZoom: number | null = null
  private wheelTimer = 0
  private readonly taps: TwoFingerTaps
  private readonly removers: (() => void)[] = []

  constructor(private readonly host: ViewInputHost) {
    this.taps = new TwoFingerTaps((action) => (action === "undo" ? host.undo() : host.redo()))
    const el = host.scroller
    this.on(el, "pointerdown", (e) => this.onDown(e as PointerEvent))
    this.on(el, "pointermove", (e) => this.onMove(e as PointerEvent))
    this.on(el, "pointerup", (e) => this.onUp(e as PointerEvent))
    this.on(el, "pointercancel", (e) => this.onCancel(e as PointerEvent))
    this.on(el, "wheel", (e) => this.onWheel(e as WheelEvent), { passive: false })
    // WHY: iOS can still start a selection or the magnifier on a long press.
    this.on(el, "touchstart", (e) => e.preventDefault(), { passive: false })
    this.on(el, "contextmenu", (e) => e.preventDefault())
    // Safari gesture events: a trackpad pinch on the Mac. On the iPad the
    // pointer events handle the pinch, so these only stop the page zoom.
    this.on(el, "gesturestart", (e) => this.onGesture(e, "start"), { passive: false })
    this.on(el, "gesturechange", (e) => this.onGesture(e, "change"), { passive: false })
    this.on(el, "gestureend", (e) => this.onGesture(e, "end"), { passive: false })
    this.on(window, "keydown", (e) => this.onKey(e as KeyboardEvent))
  }

  destroy(): void {
    for (const remove of this.removers) remove()
    cancelAnimationFrame(this.inertiaFrame)
    clearTimeout(this.tapTimer)
    clearTimeout(this.wheelTimer)
  }

  private on(target: EventTarget, type: string, handler: (event: Event) => void, options?: AddEventListenerOptions): void {
    target.addEventListener(type, handler, options)
    this.removers.push(() => target.removeEventListener(type, handler, options))
  }

  // ---- Pen and mouse ----------------------------------------------------

  private onDown(e: PointerEvent): void {
    if (e.pointerType === "touch") return this.touchDown(e)
    if (e.pointerType === "mouse" && e.button !== 0) return
    if (this.drawPointer !== null) return
    this.stopInertia()
    if (!this.host.drawStart(e)) return
    e.preventDefault()
    this.drawPointer = e.pointerId
    try {
      this.host.scroller.setPointerCapture(e.pointerId)
    } catch {
      // A synthetic event has no real pointer to capture.
    }
  }

  private onMove(e: PointerEvent): void {
    if (e.pointerType === "touch") return this.touchMove(e)
    if (e.pointerId !== this.drawPointer) return
    e.preventDefault()
    const coalesced = typeof e.getCoalescedEvents === "function" ? e.getCoalescedEvents() : []
    const predicted = typeof e.getPredictedEvents === "function" ? e.getPredictedEvents() : []
    // A synthetic event has no coalesced events. It counts as one sample.
    this.host.drawMove(coalesced.length > 0 ? coalesced : [e], predicted)
  }

  private onUp(e: PointerEvent): void {
    if (e.pointerType === "touch") return this.touchUp(e)
    if (e.pointerId !== this.drawPointer) return
    this.drawPointer = null
    this.host.drawEnd(e)
  }

  private onCancel(e: PointerEvent): void {
    if (e.pointerType === "touch") {
      this.taps.pointerCancel(e.pointerId)
      this.touches.delete(e.pointerId)
      this.resetTouchMode()
      return
    }
    if (e.pointerId !== this.drawPointer) return
    this.drawPointer = null
    this.host.drawCancel()
  }

  // ---- Touch: scroll, pinch and taps ------------------------------------

  private touchDown(e: PointerEvent): void {
    // The palm rule: no touch counts while the stylus draws.
    if (this.drawPointer !== null) return
    this.stopInertia()
    this.touches.set(e.pointerId, { x: e.clientX, y: e.clientY, startX: e.clientX, startY: e.clientY })
    this.taps.pointerDown(e.pointerId, e.clientX, e.clientY, e.timeStamp)
    this.scheduleTapTick()
    try {
      this.host.scroller.setPointerCapture(e.pointerId)
    } catch {
      // A synthetic event has no real pointer to capture.
    }
    // A new finger starts a new movement: the old one ends.
    if (this.mode === "pinch" || this.mode === "scroll") this.host.zoomEnd()
    this.mode = "pending"
    this.pinch = null
    this.velocity = { x: 0, y: 0, time: e.timeStamp }
  }

  private touchMove(e: PointerEvent): void {
    const touch = this.touches.get(e.pointerId)
    if (!touch) return
    const dx = e.clientX - touch.x
    const dy = e.clientY - touch.y
    touch.x = e.clientX
    touch.y = e.clientY
    this.taps.pointerMove(e.pointerId, e.clientX, e.clientY)
    const list = [...this.touches.values()]
    // WHY a slop: a tap moves a little. It must never scroll or zoom.
    if (this.mode === "pending") {
      const moved = list.some((t) => Math.hypot(t.x - t.startX, t.y - t.startY) > TAP_MAX_MOVE_PX)
      if (!moved) return
      this.mode = list.length >= 2 ? "pinch" : "scroll"
    }
    if (this.mode === "scroll" && list.length === 1) {
      this.host.scroller.scrollLeft -= dx
      this.host.scroller.scrollTop -= dy
      const dt = Math.max(1, e.timeStamp - this.velocity.time)
      this.velocity = { x: 0.8 * (dx / dt) + 0.2 * this.velocity.x, y: 0.8 * (dy / dt) + 0.2 * this.velocity.y, time: e.timeStamp }
      return
    }
    if (this.mode === "pinch" && list.length >= 2) {
      const [a, b] = list as [TouchPoint, TouchPoint]
      const distance = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y))
      const cx = (a.x + b.x) / 2
      const cy = (a.y + b.y) / 2
      if (!this.pinch) {
        this.pinch = { distance, zoom: this.host.zoom(), cx, cy }
        return
      }
      // Pan with the center, then zoom around it.
      this.host.scroller.scrollLeft -= cx - this.pinch.cx
      this.host.scroller.scrollTop -= cy - this.pinch.cy
      this.pinch.cx = cx
      this.pinch.cy = cy
      this.host.zoomTo((this.pinch.zoom * distance) / this.pinch.distance, cx, cy)
    }
  }

  private touchUp(e: PointerEvent): void {
    if (!this.touches.delete(e.pointerId)) return
    this.taps.pointerUp(e.pointerId, e.timeStamp)
    this.scheduleTapTick()
    if (this.touches.size > 0) {
      // One finger of a pinch went up. The other finger does nothing more.
      if (this.mode === "pinch") this.mode = "none"
      return
    }
    if (this.mode === "scroll" && e.timeStamp - this.velocity.time < 80) this.startInertia(this.velocity.x, this.velocity.y)
    this.resetTouchMode()
  }

  private resetTouchMode(): void {
    if (this.touches.size > 0) return
    if (this.mode === "pinch") this.host.zoomEnd()
    this.mode = "none"
    this.pinch = null
  }

  private scheduleTapTick(): void {
    clearTimeout(this.tapTimer)
    const deadline = this.taps.deadline()
    if (deadline === null) return
    // WHY performance.now(): event.timeStamp uses the same clock.
    this.tapTimer = window.setTimeout(() => this.taps.tick(performance.now()), Math.max(0, deadline - performance.now()) + 5)
  }

  private startInertia(vx: number, vy: number): void {
    let speedX = vx
    let speedY = vy
    let last = performance.now()
    const step = (now: number): void => {
      const dt = Math.min(64, now - last)
      last = now
      this.host.scroller.scrollLeft -= speedX * dt
      this.host.scroller.scrollTop -= speedY * dt
      const decay = Math.pow(INERTIA_FRICTION, dt / 16)
      speedX *= decay
      speedY *= decay
      if (Math.hypot(speedX, speedY) > INERTIA_MIN_SPEED) this.inertiaFrame = requestAnimationFrame(step)
    }
    if (Math.hypot(speedX, speedY) > INERTIA_MIN_SPEED) this.inertiaFrame = requestAnimationFrame(step)
  }

  private stopInertia(): void {
    cancelAnimationFrame(this.inertiaFrame)
  }

  // ---- Wheel, Safari gestures and keys ----------------------------------

  private onWheel(e: WheelEvent): void {
    if (!e.ctrlKey) return
    e.preventDefault()
    this.host.zoomTo(this.host.zoom() * Math.exp(-e.deltaY * 0.01), e.clientX, e.clientY)
    clearTimeout(this.wheelTimer)
    this.wheelTimer = window.setTimeout(() => this.host.zoomEnd(), 200)
  }

  private onGesture(event: Event, phase: "start" | "change" | "end"): void {
    event.preventDefault()
    if (this.touches.size > 0) return
    const e = event as Event & { scale?: number; clientX?: number; clientY?: number }
    if (phase === "start") this.gestureZoom = this.host.zoom()
    if (this.gestureZoom === null || typeof e.scale !== "number") return
    const rect = this.host.scroller.getBoundingClientRect()
    const x = e.clientX ?? rect.left + rect.width / 2
    const y = e.clientY ?? rect.top + rect.height / 2
    this.host.zoomTo(this.gestureZoom * e.scale, x, y)
    if (phase === "end") {
      this.gestureZoom = null
      this.host.zoomEnd()
    }
  }

  private onKey(e: KeyboardEvent): void {
    if (!e.metaKey || e.key.toLowerCase() !== "z") return
    const target = e.target as HTMLElement | null
    if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return
    e.preventDefault()
    if (e.shiftKey) this.host.redo()
    else this.host.undo()
  }
}
