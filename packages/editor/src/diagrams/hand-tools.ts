import { CaptureUpdateAction, restoreElements } from "@excalidraw/excalidraw"
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types"
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types"
import { SIZE_RANGES } from "../app/sizes"
import { HOLD_MS, HOLD_SLOP_PX, HoldDetector, realClock } from "../ink/hold-detector"
import { GROW_AFTER_MS, HoldGrow } from "../ink/hold-grow"
import { loopLength, MIN_LOOP_LENGTH } from "../ink/lasso-select"
import type { FlatPoints } from "../ink/point-codec"
import { detectScribble } from "../ink/scribble-detect"
import type { DetectedShape } from "../ink/shape-detect"
import { logHoldMoved, shapeOrLogMiss } from "../ink/shape-log"
import { ShapeResize } from "../ink/shape-resize"
import { keepLiftPoint } from "../ink/stroke-line"
import { paintLive } from "../viewer/ink-paint"
import { toLayer, toScene, type SceneView } from "./diagram-coords"
import { deletedCopy, partCut, scribbledLines, sweepOf, wholeHits } from "./hand-erase"
import { freshStamp, handItem, handWidth, HAND_HIGHLIGHT_OPACITY, PAGE_UNIT, type HandStyle, type SceneItem } from "./hand-line"
import { lassoPick } from "./hand-lasso"
import { shapeItem } from "./hand-shape"

// The x-pdf tools in a diagram (unit 4.9). This file is the thin glue between
// the pointer events, a canvas for the live line, and the scene of Excalidraw.
// Every rule sits in a pure file (hand-line, hand-erase, hand-shape, hand-lasso).
// This file is part of the lazy chunk: it imports Excalidraw.
//
// How it works:
// - A stylus or a mouse that touches the canvas, with a tool on, goes to this
//   file and not to Excalidraw. A finger never does: it scrolls and zooms
//   (excalidraw-mount.ts, Q-A 5.3 line 1).
// - The live line shows on a canvas above Excalidraw. At pen up it becomes an
//   element of the scene, and Excalidraw records it for Undo.

export type HandTool = "pen" | "highlighter" | "eraser" | "lasso"

// The touch events that Excalidraw reads on its canvas.
const TOUCH_TYPES = ["touchstart", "touchend"] as const

// The tool state of the toolbar, read at each pen down.
export interface HandSettings {
  tool: HandTool
  color: string
  // The pen width in page units.
  width: number
  eraserMode: "whole" | "part"
  // The eraser radius in screen pixels.
  eraserSize: number
  // The setting "scribble to erase".
  scribble: boolean
}

export interface HandHost {
  // The tool that is on, or null when Excalidraw has the tool.
  settings(): HandSettings | null
  // The user picked a tool of Excalidraw (a button or a key): the x-pdf tool goes off.
  excalidrawPicked(): void
  // The keys P and 7, E and 0 of Excalidraw pick the x-pdf pen and eraser instead.
  shortcut(tool: "pen" | "eraser"): void
  // A loop picked elements: the x-pdf lasso goes off so the handles work.
  lassoPicked(): void
  // True when the point lies on the floating toolbar (unit 4.10 line 2). Leave it out
  // when the host has no floating toolbar.
  onBar?(x: number, y: number): boolean
}

interface Live {
  id: number
  tool: "pen" | "highlighter"
  color: string
  // Page units. The highlighter grows while the pen holds still.
  width: number
  points: FlatPoints
  shape: DetectedShape | null
  // Resize after hold to shape, set at the snap (unit 4.12).
  resize: ShapeResize | null
  hold: HoldDetector
  grow: HoldGrow | null
  growTimer: number
  growFrame: number
}

interface Sweep {
  id: number
  x: number
  y: number
  erased: boolean
  // The elements of the scene at pen down.
  before: readonly ExcalidrawElement[]
}

interface Loop {
  id: number
  points: FlatPoints
}

export class HandTools {
  private readonly layer = document.createElement("canvas")
  private live: Live | null = null
  private sweep: Sweep | null = null
  private loop: Loop | null = null
  private pointer: { x: number; y: number } | null = null
  // The canvas that holds the pen now, to let it go when the line ends early.
  private captured: { el: HTMLCanvasElement; id: number } | null = null
  private frame = 0

  constructor(
    private readonly stage: HTMLElement,
    private readonly api: () => ExcalidrawImperativeAPI,
    private readonly host: HandHost,
    theme: "light" | "dark",
  ) {
    this.layer.className = "diagram-hand-layer"
    this.layer.setAttribute("aria-hidden", "true")
    this.setTheme(theme)
    stage.append(this.layer)
    stage.addEventListener("pointerdown", this.down, true)
    stage.addEventListener("pointermove", this.move, true)
    stage.addEventListener("pointerup", this.up, true)
    stage.addEventListener("pointercancel", this.cancel, true)
    stage.addEventListener("lostpointercapture", this.lost, true)
    // WHY the document: a stuck pen sends the next contact to the canvas, also over the
    // floating bar. Only a listener above both sees it (unit 4.10 line 2, Q-A 2:8.3).
    document.addEventListener("pointerdown", this.anyDown, true)
    stage.addEventListener("click", this.click, true)
    stage.addEventListener("dblclick", this.doubleClick, true)
    for (const type of TOUCH_TYPES) stage.addEventListener(type, this.touch, { capture: true, passive: false })
    window.addEventListener("keydown", this.key, true)
    this.sync()
  }

  // WHY: the layer shows the same color as the saved line. Excalidraw paints
  // its canvas through a filter in the dark theme, so the layer gets the same one.
  setTheme(theme: "light" | "dark"): void {
    this.layer.dataset["theme"] = theme
  }

  // The toolbar changed the tool. Excalidraw gets its selection tool, so no
  // tool of Excalidraw draws at the same time (Q-A 2:3.3 line 1).
  sync(): void {
    const hand = this.host.settings()
    if (hand) this.stage.dataset["hand"] = hand.tool
    else delete this.stage.dataset["hand"]
    if (!hand) this.drop()
    else if (this.api().getAppState().activeTool.type !== "selection") this.api().setActiveTool({ type: "selection" })
  }

  // Excalidraw calls this after each change of its state.
  sawState(): void {
    const type = this.api().getAppState().activeTool.type as string
    // WHY: the hand line and the eraser of Excalidraw never stay on (Q-A 2:3.3 line 1).
    if (type === "freedraw" || type === "eraser") this.api().setActiveTool({ type: "selection" })
    else if (type !== "selection" && this.host.settings()) this.host.excalidrawPicked()
  }

  destroy(): void {
    this.drop()
    this.stage.removeEventListener("pointerdown", this.down, true)
    this.stage.removeEventListener("pointermove", this.move, true)
    this.stage.removeEventListener("pointerup", this.up, true)
    this.stage.removeEventListener("pointercancel", this.cancel, true)
    this.stage.removeEventListener("lostpointercapture", this.lost, true)
    document.removeEventListener("pointerdown", this.anyDown, true)
    this.stage.removeEventListener("click", this.click, true)
    this.stage.removeEventListener("dblclick", this.doubleClick, true)
    for (const type of TOUCH_TYPES) this.stage.removeEventListener(type, this.touch, true)
    window.removeEventListener("keydown", this.key, true)
    cancelAnimationFrame(this.frame)
    this.layer.remove()
  }

  // ---- Events ---------------------------------------------------------------

  private get busy(): boolean {
    return this.live !== null || this.sweep !== null || this.loop !== null
  }

  // WHY the stage rect and not appState.offsetLeft and offsetTop: Excalidraw
  // updates those two values late. When the toolbar changes its height, the
  // canvas moves at once, but the offset follows a frame or more later. A line
  // that starts in that gap would land 48 px away from the live line.
  private view(): SceneView {
    const state = this.api().getAppState()
    const rect = this.stage.getBoundingClientRect()
    return { offsetLeft: rect.left, offsetTop: rect.top, scrollX: state.scrollX, scrollY: state.scrollY, zoom: state.zoom.value }
  }

  private readonly down = (event: Event): void => {
    const e = event as PointerEvent
    const hand = this.host.settings()
    if (!hand || e.pointerType === "touch" || !(e.target instanceof HTMLCanvasElement)) return
    if (e.pointerType === "mouse" && e.button !== 0) return
    // WHY: a stylus and a mouse have one contact. A new contact while one is
    // open means that the up of the old one got lost, so the old one ends now.
    // Before this, a lost up blocked every later stroke and rub (Q-A 2:6.1).
    if (this.busy) this.endOpen()
    // WHY: Excalidraw must not see this contact. It would select or draw as well.
    e.stopPropagation()
    e.preventDefault()
    // WHY: a contact on the floating bar never draws. It only reaches this canvas when a
    // stuck pen capture sent it here, and anyDown has let that capture go (Q-A 2:8.3).
    if (this.host.onBar?.(e.clientX, e.clientY)) return
    try {
      e.target.setPointerCapture(e.pointerId)
      this.captured = { el: e.target, id: e.pointerId }
    } catch {
      // A synthetic pointer has no capture.
    }
    const [x, y] = toScene(this.view(), e.clientX, e.clientY)
    this.pointer = { x: e.clientX, y: e.clientY }
    if (hand.tool === "eraser") {
      this.sweep = { id: e.pointerId, x, y, erased: false, before: this.api().getSceneElementsIncludingDeleted() }
      this.erase(hand, x, y, x, y)
    } else if (hand.tool === "lasso") {
      this.loop = { id: e.pointerId, points: [x, y] }
    } else {
      this.startLine(hand, hand.tool, e, x, y)
    }
    this.schedule()
  }

  private startLine(hand: HandSettings, tool: "pen" | "highlighter", e: PointerEvent, x: number, y: number): void {
    const live: Live = {
      id: e.pointerId,
      tool,
      color: hand.color,
      width: hand.width,
      points: [x, y],
      shape: null,
      resize: null,
      // WHY the break callback: see pdf-view.ts. A diagram writes the same log lines (Q-A 2:14.4).
      hold: new HoldDetector(() => this.shapeLine(), realClock, HOLD_MS, HOLD_SLOP_PX, (paused, moved) => this.holdBroke(paused, moved)),
      grow: null,
      growTimer: 0,
      growFrame: 0,
    }
    this.live = live
    live.hold.start(e.clientX, e.clientY)
    if (tool === "highlighter") {
      live.grow = new HoldGrow()
      live.grow.start(e.clientX, e.clientY, performance.now(), hand.width, SIZE_RANGES.highlighter.max)
      live.growTimer = window.setTimeout(() => {
        live.growTimer = 0
        this.growStep(live)
      }, GROW_AFTER_MS)
    }
  }

  private readonly move = (event: Event): void => {
    const e = event as PointerEvent
    const id = this.live?.id ?? this.sweep?.id ?? this.loop?.id
    if (id === undefined || e.pointerId !== id) return
    e.stopPropagation()
    e.preventDefault()
    const hand = this.host.settings()
    const view = this.view()
    const list = typeof e.getCoalescedEvents === "function" && e.getCoalescedEvents().length > 0 ? e.getCoalescedEvents() : [e]
    this.pointer = { x: e.clientX, y: e.clientY }
    for (const point of list) {
      const [x, y] = toScene(view, point.clientX, point.clientY)
      if (this.live) this.addPoint(this.live, x, y, point)
      else if (this.sweep && hand) {
        this.erase(hand, this.sweep.x, this.sweep.y, x, y)
        this.sweep.x = x
        this.sweep.y = y
      } else if (this.loop) this.loop.points.push(x, y)
    }
    this.schedule()
  }

  private addPoint(live: Live, x: number, y: number, e: PointerEvent): void {
    // After the snap the pen resizes the shape until the lift, as on a PDF (unit 4.12). The
    // dead zone and the least size are in screen px, so the scale is the zoom of the scene.
    if (live.shape) {
      const points = live.resize?.move(x, y, this.view().zoom)
      if (points) live.shape = { ...live.shape, points }
      return
    }
    const n = live.points.length
    if (live.points[n - 2] === x && live.points[n - 1] === y) return
    live.points.push(x, y)
    live.hold.move(e.clientX, e.clientY)
    const grow = live.grow
    if (!grow) return
    const now = performance.now()
    if (grow.phase(now) === "ended") return
    grow.move(e.clientX, e.clientY, now)
    if (grow.phase(now) !== "ended") return
    // The pen moved: the line keeps the width that it has now.
    this.stopGrowTimers(live)
    live.width = grow.widthAt(now)
  }

  private readonly up = (event: Event): void => {
    const e = event as PointerEvent
    if (this.live?.id === e.pointerId) {
      e.stopPropagation()
      this.finishLine(e.clientX, e.clientY)
    } else if (this.sweep?.id === e.pointerId) {
      e.stopPropagation()
      this.finishSweep()
    } else if (this.loop?.id === e.pointerId) {
      e.stopPropagation()
      this.finishLoop()
    }
  }

  private readonly cancel = (event: Event): void => {
    const e = event as PointerEvent
    if (this.sweep?.id === e.pointerId) {
      e.stopPropagation()
      this.finishSweep()
    } else if (e.pointerId === (this.live?.id ?? this.loop?.id)) {
      e.stopPropagation()
      this.drop()
    }
  }

  // WHY a click test: a button of Excalidraw (a box, an arrow, the hand) gives
  // the tool to Excalidraw. The selection button is on already, so Excalidraw
  // sends no state change for it.
  private readonly click = (event: Event): void => {
    if (!this.host.settings()) return
    if (event.target instanceof Element && event.target.closest("label.ToolIcon")) this.host.excalidrawPicked()
  }

  // WHY: Safari on an iPad sends touch events after the pointer events of each
  // contact. Excalidraw reads two touches within 300 ms as a double tap, and in
  // its selection tool a double tap opens a text box (App.tsx onTouchStart).
  // An x-pdf tool keeps that selection tool on, so quick pen strokes opened text
  // boxes (Q-A 2:6.1). So Excalidraw gets no touch event of the canvas while an
  // x-pdf tool is on. In pen mode it gets no touch event of a finger either: a
  // finger only scrolls, zooms, undoes and redoes (Q-A 5.3, Q-A 23.2).
  private readonly touch = (event: Event): void => {
    if (!(event.target instanceof HTMLCanvasElement)) return
    const e = event as TouchEvent
    const contacts = [...Array.from(e.touches ?? []), ...Array.from(e.changedTouches ?? [])] as (Touch & { touchType?: string })[]
    const finger = contacts.some((contact) => contact.touchType !== "stylus")
    if (!this.host.settings() && !(finger && this.api().getAppState().penMode)) return
    e.stopPropagation()
    // WHY: Excalidraw stops the default of a touch start on iOS (no Scribble, no
    // double tap zoom). Its listener no longer runs, so this one does it.
    if (e.type === "touchstart" && e.cancelable) e.preventDefault()
  }

  // WHY: two quick clicks of a mouse with an x-pdf tool on are two strokes, not
  // a double click. Excalidraw would open a text box for them.
  private readonly doubleClick = (event: Event): void => {
    if (!this.host.settings() || !(event.target instanceof HTMLCanvasElement)) return
    event.stopPropagation()
    event.preventDefault()
  }

  // Ends the open line, rub or loop as if its pen went up at the last point.
  private endOpen(): void {
    const at = this.pointer
    if (this.live && at) this.finishLine(at.x, at.y)
    else if (this.sweep) this.finishSweep()
    else if (this.loop) this.finishLoop()
    else this.drop()
    this.release()
  }

  // Lets the canvas give the pen back. A later contact then goes to the element under it.
  private release(): void {
    const held = this.captured
    this.captured = null
    if (!held) return
    try {
      if (held.el.hasPointerCapture(held.id)) held.el.releasePointerCapture(held.id)
    } catch {
      // The pointer is gone already.
    }
  }

  // A new contact starts on the floating bar while a line is open: the up of the old
  // pen got lost. End the line and drop the capture, so this and the next tap work.
  private readonly anyDown = (event: Event): void => {
    const e = event as PointerEvent
    if (!this.busy || !this.host.onBar?.(e.clientX, e.clientY)) return
    this.endOpen()
  }

  // The browser took the pen away from the canvas before a pen up came (a lost capture).
  private readonly lost = (event: Event): void => {
    const e = event as PointerEvent
    const id = this.live?.id ?? this.sweep?.id ?? this.loop?.id
    // WHY the target test: the pen got a new holder at the pen down. The late event of the old holder is no loss.
    if (id === undefined || e.pointerId !== id || e.target !== this.captured?.el) return
    this.endOpen()
  }

  private readonly key = (event: KeyboardEvent): void => {
    if (event.metaKey || event.ctrlKey || event.altKey || !this.stage.isConnected) return
    const target = event.target
    // WHY only text fields: a click on a tool button of Excalidraw leaves the focus on a radio input.
    const typing = target instanceof HTMLInputElement ? !["radio", "checkbox", "button", "range"].includes(target.type) : target instanceof HTMLElement && (target.tagName === "TEXTAREA" || target.isContentEditable)
    if (typing) return
    const key = event.key.toLowerCase()
    const tool = key === "p" || key === "7" ? "pen" : key === "e" || key === "0" ? "eraser" : null
    if (!tool) return
    // WHY: the keys of the pencil and the eraser of Excalidraw pick the x-pdf pen
    // and eraser, so no key leaves the pencil of Excalidraw on.
    event.preventDefault()
    event.stopPropagation()
    this.host.shortcut(tool)
  }

  // ---- Pen and highlighter --------------------------------------------------

  private shapeLine(): void {
    const live = this.live
    if (!live || live.shape) return
    const found = shapeOrLogMiss(live.points, this.view().zoom, live.tool)
    if (!found) return
    const n = live.points.length
    live.resize = found.frame ? new ShapeResize(found.frame, { x: live.points[n - 2] as number, y: live.points[n - 1] as number }) : null
    live.shape = found
    this.stopGrowTimers(live)
    this.schedule()
  }

  private holdBroke(pausedMs: number, movedPx: number): void {
    const live = this.live
    if (live && !live.shape) logHoldMoved(live.points, this.view().zoom, live.tool, pausedMs, movedPx)
  }

  private growStep(live: Live): void {
    live.growFrame = 0
    const grow = live.grow
    const now = performance.now()
    if (!grow || this.live !== live || grow.phase(now) !== "growing") return
    live.width = grow.widthAt(now)
    this.schedule()
    if (!grow.atMax(now)) live.growFrame = requestAnimationFrame(() => this.growStep(live))
  }

  private stopGrowTimers(live: Live): void {
    window.clearTimeout(live.growTimer)
    live.growTimer = 0
    cancelAnimationFrame(live.growFrame)
    live.growFrame = 0
  }

  private finishLine(clientX: number, clientY: number): void {
    const live = this.live
    if (!live) return
    live.hold.stop()
    live.grow?.stop()
    this.stopGrowTimers(live)
    const view = this.view()
    if (!live.shape) {
      const [x, y] = toScene(view, clientX, clientY)
      if (keepLiftPoint(live.points, x, y, view.zoom)) live.points.push(x, y)
    }
    this.live = null
    const hand = this.host.settings()
    // Scribble to erase: the pen only, and not after a shape (as on a PDF, Q-A 24.3).
    if (live.tool === "pen" && !live.shape && hand?.scribble) {
      const scribble = detectScribble(live.points, view.zoom, handWidth(live.width))
      const ids = scribble ? scribbledLines(scribble.area, this.items()) : []
      if (ids.length > 0) {
        this.deleteIds(ids, CaptureUpdateAction.IMMEDIATELY)
        this.clearLayer()
        return
      }
    }
    // WHY two points for a tap: a freedraw element needs a line to show a dot.
    if (live.points.length === 2) live.points.push(live.points[0] as number, live.points[1] as number)
    const style: HandStyle = { tool: live.tool, color: live.color, width: live.width }
    const item = live.shape ? shapeItem(live.shape, style, freshStamp()) : handItem(live.points, style, freshStamp())
    if (item) this.write([], [item], CaptureUpdateAction.IMMEDIATELY)
    this.clearLayer()
  }

  // ---- Eraser ---------------------------------------------------------------

  private items(): SceneItem[] {
    return this.api().getSceneElements() as unknown as SceneItem[]
  }

  private erase(hand: HandSettings, ax: number, ay: number, bx: number, by: number): void {
    const sweep = sweepOf(ax, ay, bx, by, hand.eraserSize, this.view().zoom)
    if (hand.eraserMode === "whole") {
      const ids = wholeHits(this.items(), sweep)
      if (ids.length === 0) return
      this.deleteIds(ids, CaptureUpdateAction.NEVER)
    } else {
      const cut = partCut(this.items(), sweep, freshStamp)
      if (cut.remove.length === 0) return
      this.write(cut.remove, cut.add, CaptureUpdateAction.NEVER)
    }
    if (this.sweep) this.sweep.erased = true
  }

  // WHY: Excalidraw does not record an update that it captures "eventually" when
  // the next update changes nothing. So the steps of a rub show with NEVER. At
  // pen up the scene goes back to its state at pen down, and the whole rub goes
  // in as one update that Excalidraw records. One Undo then brings back the
  // whole rub (Q-A 2:3.3 line 4).
  private finishSweep(): void {
    const sweep = this.sweep
    this.sweep = null
    this.pointer = null
    this.clearLayer()
    if (!sweep?.erased) return
    const api = this.api()
    const result = api.getSceneElementsIncludingDeleted()
    api.updateScene({ elements: sweep.before, captureUpdate: CaptureUpdateAction.NEVER })
    api.updateScene({ elements: result, captureUpdate: CaptureUpdateAction.IMMEDIATELY })
  }

  private deleteIds(ids: string[], capture: typeof CaptureUpdateAction[keyof typeof CaptureUpdateAction]): void {
    this.write(ids, [], capture)
  }

  // Marks the `remove` elements as deleted and adds the new ones, in one update.
  private write(remove: string[], add: SceneItem[], capture: typeof CaptureUpdateAction[keyof typeof CaptureUpdateAction]): void {
    const api = this.api()
    const gone = new Set(remove)
    const stamp = freshStamp()
    const next = api.getSceneElementsIncludingDeleted().map((element) => (gone.has(element.id) ? (deletedCopy(element as unknown as SceneItem, stamp) as unknown as typeof element) : element))
    // WHY restoreElements: it fills the fields that Excalidraw expects on a new element.
    const fresh = restoreElements(add as never, null, { refreshDimensions: false })
    api.updateScene({ elements: [...next, ...fresh], captureUpdate: capture })
  }

  // ---- Lasso ----------------------------------------------------------------

  private finishLoop(): void {
    const loop = this.loop
    this.loop = null
    this.clearLayer()
    if (!loop) return
    const view = this.view()
    // A loop shorter than a tap stays a tap (as on a PDF). The length is in screen pixels.
    if (loopLength(loop.points) * view.zoom < MIN_LOOP_LENGTH * PAGE_UNIT) return
    const ids = lassoPick(this.items() as unknown as SceneItem[], loop.points)
    this.api().updateScene({ appState: { selectedElementIds: Object.fromEntries(ids.map((id) => [id, true])) } as never, captureUpdate: CaptureUpdateAction.NEVER })
    this.api().setActiveTool({ type: "selection" })
    if (ids.length > 0) this.host.lassoPicked()
  }

  // ---- The layer ------------------------------------------------------------

  private drop(): void {
    if (this.live) {
      this.live.hold.stop()
      this.stopGrowTimers(this.live)
    }
    this.live = null
    this.sweep = null
    this.loop = null
    this.pointer = null
    this.clearLayer()
  }

  private clearLayer(): void {
    const ctx = this.layer.getContext("2d")
    if (ctx) {
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.clearRect(0, 0, this.layer.width, this.layer.height)
    }
  }

  private schedule(): void {
    if (this.frame) return
    this.frame = requestAnimationFrame(() => {
      this.frame = 0
      this.paint()
    })
  }

  private paint(): void {
    const rect = this.stage.getBoundingClientRect()
    const dpr = window.devicePixelRatio || 1
    const width = Math.max(1, Math.round(rect.width * dpr))
    const height = Math.max(1, Math.round(rect.height * dpr))
    if (this.layer.width !== width || this.layer.height !== height) {
      this.layer.width = width
      this.layer.height = height
    }
    const ctx = this.layer.getContext("2d")
    if (!ctx) return
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, width, height)
    const view = this.view()
    const [ox, oy] = toLayer(view, 0, 0)
    ctx.setTransform(dpr * view.zoom, 0, 0, dpr * view.zoom, dpr * ox, dpr * oy)
    const live = this.live
    if (live) {
      const highlighter = live.tool === "highlighter"
      paintLive(ctx, live.shape ? live.shape.points : live.points, handWidth(live.width), live.color, highlighter, live.shape?.kind, HAND_HIGHLIGHT_OPACITY / 100)
    }
    if (this.loop && this.loop.points.length >= 4) {
      ctx.save()
      ctx.lineWidth = 2 / view.zoom
      ctx.setLineDash([6 / view.zoom, 4 / view.zoom])
      ctx.strokeStyle = "#1971c2"
      ctx.fillStyle = "rgba(25, 113, 194, 0.12)"
      ctx.beginPath()
      for (let i = 0; i + 1 < this.loop.points.length; i += 2) {
        if (i === 0) ctx.moveTo(this.loop.points[0] as number, this.loop.points[1] as number)
        else ctx.lineTo(this.loop.points[i] as number, this.loop.points[i + 1] as number)
      }
      ctx.closePath()
      ctx.fill()
      ctx.stroke()
      ctx.restore()
    }
    const hand = this.host.settings()
    if (this.sweep && this.pointer && hand) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.lineWidth = 1.5
      ctx.strokeStyle = "#868e96"
      ctx.beginPath()
      ctx.arc(this.pointer.x - rect.left, this.pointer.y - rect.top, hand.eraserSize, 0, Math.PI * 2)
      ctx.stroke()
    }
  }
}
