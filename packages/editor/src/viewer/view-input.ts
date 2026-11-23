import { TouchLog, sameContact, type ContactKind, type PointerContact } from "../input/contact-kind"
import { FingerTaps, MULTI_TAP_GAP_MS, TAP_MAX_MOVE_PX } from "../input/finger-taps"
import { clientLog } from "../app/client-log-setup"
import { canFling } from "./pinch-policy"

// Two fingers zoom only after their distance changes by this part. Below it
// they scroll. 8 percent is about 16 px for fingers 200 px apart.
export const PINCH_START_RATIO = 0.08

// Sorts the input of the PDF view (Q-A 5.3 lines 1 and 2):
// - The stylus draws or erases. It never scrolls. contact-kind.ts finds the
//   stylus also when Safari reports it as pointerType "touch" (Q-A 6.2).
// - pointerType "mouse" draws or erases with the left button.
// - A finger never draws. One or two fingers scroll. Two fingers pinch to
//   zoom around their center once their distance changes by 8 percent.
//   When one finger of two lifts, the other finger goes on to scroll.
//   Two-finger taps are undo and redo.
// - While a pen or mouse stroke is down, touches do nothing. WHY: the palm
//   rests on the glass while the stylus writes.
// - A plain wheel scrolls (the browser does it). Ctrl+wheel (a trackpad pinch
//   in Chromium) and the gesture events of Safari on the Mac zoom.
// - Cmd+Z is undo, Cmd+Shift+Z is redo.
// - Lock (Q-A 7.4 line 2): the stylus and a mouse drag scroll like a finger.
//   Nothing draws. Pinch zoom still works.
//
// WHY touch-action none and our own finger scroll: with native scroll, iOS
// Safari takes a finger that moves and sends pointercancel. The pinch, the
// tap count and the palm rule then lose their touches. With touch-action
// none, every touch reaches this code, and the stylus never scrolls the page.
// The cost is a scroll that this code makes, with its own inertia.

export interface ViewInputHost {
  readonly scroller: HTMLElement
  drawStart(event: PointerEvent): boolean
  drawMove(points: PointerEvent[]): void
  // No event when the stroke ends with no last point (a lost capture).
  drawEnd(event: PointerEvent | null): void
  drawCancel(): void
  zoom(): number
  zoomTo(zoom: number, clientX: number, clientY: number): void
  zoomEnd(): void
  // True when the undo or the redo changed something (two-finger-taps.ts needs it).
  undo(): boolean
  redo(): boolean
  // True while Lock is on.
  locked(): boolean
  // One finger touched the page and lifted with no move (a tap). WHY: a finger
  // never draws, but the text box and comment tools use a tap.
  fingerTap(event: PointerEvent): void
}

interface TouchPoint {
  x: number
  y: number
  startX: number
  startY: number
}

const INERTIA_FRICTION = 0.95 // per frame of 16 ms
const INERTIA_MIN_SPEED = 0.02 // px per ms

function contactOf(e: PointerEvent): PointerContact {
  return { pointerType: e.pointerType, width: e.width, height: e.height, x: e.clientX, y: e.clientY, time: e.timeStamp }
}

export class ViewInput {
  private drawPointer: number | null = null
  // The kind of each pointer that is down on the view.
  private readonly kinds = new Map<number, ContactKind>()
  private readonly touchLog = new TouchLog()
  // The pointerdown of each finger contact. A Touch of the stylus that comes
  // after its pointerdown turns the contact into the stylus.
  private readonly fingerDowns = new Map<number, PointerEvent>()
  private readonly touches = new Map<number, TouchPoint>()
  private mode: "none" | "pending" | "scroll" | "pinch" | "blocked" = "none"
  private pinch: { distance: number; zoom: number; cx: number; cy: number; zooming: boolean } | null = null
  private velocity = { x: 0, y: 0, time: 0 }
  private inertiaFrame = 0
  // The most fingers that were down in this touch. Two fingers or more never glide (pinch-policy.ts).
  private fingers = 0
  // The pointerdown of a finger that may become a tap. A second finger or a
  // move clears it.
  private tapCandidate: PointerEvent | null = null
  private gestureZoom: number | null = null
  private wheelTimer = 0
  private readonly taps: FingerTaps
  private tapTimer = 0
  private readonly removers: (() => void)[] = []

  constructor(private readonly host: ViewInputHost) {
    this.taps = new FingerTaps((action) => (action === "undo" ? host.undo() : host.redo()), (run) => clientLog.add("finger-taps", `fingers ${run.fingers}, taps ${run.taps}, action ${run.action}`))
    const el = host.scroller
    this.on(el, "pointerdown", (e) => this.onDown(e as PointerEvent))
    this.on(el, "pointermove", (e) => this.onMove(e as PointerEvent))
    this.on(el, "pointerup", (e) => this.onUp(e as PointerEvent))
    this.on(el, "pointercancel", (e) => this.onCancel(e as PointerEvent))
    // WHY: a pointer that loses its capture with no pointerup must not stay
    // down. A stale pointer blocks the next stroke or turns a touch into a pinch.
    this.on(el, "lostpointercapture", (e) => this.onLostCapture(e as PointerEvent))
    this.on(el, "wheel", (e) => this.onWheel(e as WheelEvent), { passive: false })
    // WHY preventDefault: iOS can still start a selection or the magnifier on
    // a long press.
    this.on(el, "touchstart", (e) => this.onTouchStart(e as TouchEvent), { passive: false })
    this.on(el, "contextmenu", (e) => {
      if (!(e.target as Element | null)?.closest?.("[data-no-draw]")) e.preventDefault()
    })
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
    clearTimeout(this.wheelTimer)
    clearTimeout(this.tapTimer)
    this.taps.flush()
  }

  private on(target: EventTarget, type: string, handler: (event: Event) => void, options?: AddEventListenerOptions): void {
    target.addEventListener(type, handler, options)
    this.removers.push(() => target.removeEventListener(type, handler, options))
  }

  // ---- Pen and mouse ----------------------------------------------------

  private onDown(e: PointerEvent): void {
    // WHY: a button on the page (the note "Page did not load", a note icon)
    // takes its own tap. It never starts a stroke or a scroll.
    if ((e.target as Element | null)?.closest?.("[data-no-draw]")) return
    let kind = this.touchLog.classify(contactOf(e))
    if (kind === "mouse" && e.button !== 0) return
    if (this.host.locked()) kind = "finger"
    if (kind === "finger") {
      this.kinds.set(e.pointerId, kind)
      this.fingerDowns.set(e.pointerId, e)
      return this.touchDown(e)
    }
    this.kinds.set(e.pointerId, kind)
    this.penDown(e)
  }

  private penDown(e: PointerEvent): void {
    if (this.drawPointer !== null) return
    this.stopInertia()
    if (!this.host.drawStart(e)) return
    // WHY: a resting palm that preceded the pen must not finish a tap pair.
    for (const id of this.touches.keys()) this.taps.pointerCancel(id)
    this.touches.clear()
    this.mode = "none"
    e.preventDefault()
    this.drawPointer = e.pointerId
    try {
      this.host.scroller.setPointerCapture(e.pointerId)
    } catch {
      // A synthetic event has no real pointer to capture.
    }
  }

  private onTouchStart(e: TouchEvent): void {
    // WHY: a field or a button on the page (the text box, a comment icon) needs
    // its own touch to focus and to tap.
    if ((e.target as Element | null)?.closest?.("[data-no-draw]")) return
    e.preventDefault()
    for (const touch of Array.from(e.changedTouches)) {
      const stylus = (touch as Touch & { touchType?: string }).touchType === "stylus"
      const contact = { stylus, x: touch.clientX, y: touch.clientY, time: e.timeStamp }
      this.touchLog.add(contact)
      if (!stylus || this.host.locked()) continue
      for (const [id, down] of this.fingerDowns) {
        if (sameContact(contactOf(down), contact)) this.fingerToStylus(id, down)
      }
    }
  }

  // The pointerdown came first and looked like a finger. The Touch says that
  // it is the stylus: the contact leaves the touch rules and draws.
  private fingerToStylus(id: number, down: PointerEvent): void {
    this.fingerDowns.delete(id)
    this.taps.pointerCancel(id)
    this.touches.delete(id)
    this.resetTouchMode()
    this.kinds.set(id, "stylus")
    this.penDown(down)
  }

  private onMove(e: PointerEvent): void {
    const kind = this.kinds.get(e.pointerId)
    if (kind === "finger") return this.touchMove(e)
    if (kind === undefined || e.pointerId !== this.drawPointer) return
    e.preventDefault()
    const coalesced = typeof e.getCoalescedEvents === "function" ? e.getCoalescedEvents() : []
    // A synthetic event has no coalesced events. It counts as one sample.
    // WHY no predictions: guesses can retreat on the next real sample (Q-A 23.3).
    this.host.drawMove(coalesced.length > 0 ? coalesced : [e])
  }

  private onUp(e: PointerEvent): void {
    const kind = this.kinds.get(e.pointerId)
    this.kinds.delete(e.pointerId)
    this.fingerDowns.delete(e.pointerId)
    if (kind === "finger") return this.touchUp(e)
    if (e.pointerId !== this.drawPointer) return
    this.drawPointer = null
    this.host.drawEnd(e)
  }

  private onCancel(e: PointerEvent): void {
    const kind = this.kinds.get(e.pointerId)
    this.kinds.delete(e.pointerId)
    this.fingerDowns.delete(e.pointerId)
    if (kind === "finger") return this.touchCancel(e.pointerId)
    if (e.pointerId !== this.drawPointer) return
    this.drawPointer = null
    this.host.drawCancel()
  }

  private onLostCapture(e: PointerEvent): void {
    const kind = this.kinds.get(e.pointerId)
    if (kind === undefined) return
    this.kinds.delete(e.pointerId)
    this.fingerDowns.delete(e.pointerId)
    if (kind === "finger") return this.touchCancel(e.pointerId)
    if (e.pointerId !== this.drawPointer) return
    // WHY end and not cancel: the stroke so far is real ink. The event of a
    // lost capture has no reliable position, so it adds no point.
    this.drawPointer = null
    this.host.drawEnd(null)
  }

  // ---- Touch: scroll, pinch and taps ------------------------------------

  private touchCancel(id: number): void {
    this.taps.pointerCancel(id)
    this.touches.delete(id)
    if (this.mode === "pinch") {
      this.host.zoomEnd()
      this.pinch = null
      this.mode = "scroll"
    }
    this.resetTouchMode()
  }

  private touchDown(e: PointerEvent): void {
    // The palm rule: no touch counts while the stylus draws.
    if (this.drawPointer !== null) return
    this.stopInertia()
    if (this.touches.size === 0) this.fingers = 0
    this.touches.set(e.pointerId, { x: e.clientX, y: e.clientY, startX: e.clientX, startY: e.clientY })
    this.fingers = Math.max(this.fingers, this.touches.size)
    this.tapCandidate = this.touches.size === 1 ? e : null
    this.taps.pointerDown(e.pointerId, e.clientX, e.clientY, e.timeStamp)
    clearTimeout(this.tapTimer)
    try {
      this.host.scroller.setPointerCapture(e.pointerId)
    } catch {
      // A synthetic event has no real pointer to capture.
    }
    // A new finger starts a new movement: the old one ends.
    if (this.mode === "pinch" || this.mode === "scroll") this.host.zoomEnd()
    // WHY: three fingers belong only to taps. Keep their whole gesture still.
    this.mode = this.touches.size >= 3 || this.mode === "blocked" ? "blocked" : "pending"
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
    // The palm rule also holds for a touch that was down before the stroke.
    if (this.drawPointer !== null) return
    if (this.mode === "blocked") return
    const list = [...this.touches.values()]
    // WHY a slop: a tap moves a little. It must never scroll or zoom.
    if (this.mode === "pending") {
      const moved = list.some((t) => Math.hypot(t.x - t.startX, t.y - t.startY) > TAP_MAX_MOVE_PX)
      if (!moved) return
      this.tapCandidate = null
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
        this.pinch = { distance, zoom: this.host.zoom(), cx, cy, zooming: false }
        return
      }
      // Pan with the center, then zoom around it.
      const panX = cx - this.pinch.cx
      const panY = cy - this.pinch.cy
      // WHY no scroll once the zoom runs: the page column moves its picture
      // of the pages with the fingers (page-column.ts zoomTo).
      if (!this.pinch.zooming) {
        this.host.scroller.scrollLeft -= panX
        this.host.scroller.scrollTop -= panY
      }
      const dt = Math.max(1, e.timeStamp - this.velocity.time)
      this.velocity = { x: 0.8 * (panX / dt) + 0.2 * this.velocity.x, y: 0.8 * (panY / dt) + 0.2 * this.velocity.y, time: e.timeStamp }
      this.pinch.cx = cx
      this.pinch.cy = cy
      // WHY a start ratio (Q-A 17.6 "Make scrolling works for both 1 or 2
      // fingers"): two fingers that scroll never keep the same distance. The
      // zoom starts only when the distance changes clearly, and then it starts
      // from the zoom of that moment, so it does not jump.
      if (!this.pinch.zooming) {
        if (Math.abs(distance / this.pinch.distance - 1) < PINCH_START_RATIO) return
        this.pinch.zooming = true
        this.pinch.distance = distance
        this.pinch.zoom = this.host.zoom()
        return
      }
      this.host.zoomTo((this.pinch.zoom * distance) / this.pinch.distance, cx, cy)
    }
  }

  private touchUp(e: PointerEvent): void {
    if (!this.touches.delete(e.pointerId)) return
    this.taps.pointerUp(e.pointerId, e.timeStamp)
    clearTimeout(this.tapTimer)
    this.tapTimer = window.setTimeout(() => this.taps.flush(), MULTI_TAP_GAP_MS + 1)
    if (this.touches.size > 0) {
      // One finger of a pinch went up. The zoom ends here, and the other
      // finger goes on to scroll.
      // WHY zoomEnd here: before this fix the mode became "none", so the zoom
      // never ended. The page column then rendered no page again, and every
      // page except the shown one stayed white on the iPads (Q-A 15.4, 17.6).
      if (this.mode === "pinch") {
        this.host.zoomEnd()
        this.mode = "scroll"
        this.pinch = null
      }
      return
    }
    const tap = this.tapCandidate
    this.tapCandidate = null
    if (tap && tap.pointerId === e.pointerId && this.mode === "pending" && e.timeStamp - tap.timeStamp < 600) this.host.fingerTap(e)
    if (canFling(this.fingers, this.mode === "scroll", e.timeStamp - this.velocity.time)) this.startInertia(this.velocity.x, this.velocity.y)
    this.resetTouchMode()
  }

  private resetTouchMode(): void {
    if (this.touches.size > 0) return
    if (this.mode === "pinch" || this.mode === "scroll") this.host.zoomEnd()
    this.mode = "none"
    this.pinch = null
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
    if (Math.hypot(speedX, speedY) > INERTIA_MIN_SPEED) {
      // One line for each glide, with the finger count (Q-A 2:8.7 line 3). No page content.
      clientLog.add("glide", `start, fingers ${this.fingers}, speed ${Math.hypot(speedX, speedY).toFixed(2)} px/ms`)
      this.inertiaFrame = requestAnimationFrame(step)
    }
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
