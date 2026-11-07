import { icon } from "../app/icons"
import { saveToolPrefs, type ToolPrefs, type ViewState } from "../app/prefs"
import type { EraserSweep } from "../ink/eraser"
import type { InkDoc } from "../ink/ink-doc"
import { LiveStroke } from "../ink/live-stroke"
import type { FlatPoints } from "../ink/point-codec"
import { makeStroke, randomId } from "../ink/stroke-model"
import type { PageList } from "../pages/page-list"
import { rotationMatrix } from "../pages/rotation"
import type { RemoteLiveStroke } from "../sync/live-message"
import { paintLive } from "./ink-paint"
import { PageColumn } from "./page-column"
import type { PdfPool } from "./pdf-pool"
import { Toolbar } from "./toolbar"
import { ViewInput, type ViewInputHost } from "./view-input"

// The PDF view: the toolbar, the pages in one vertical scroll (page-column.ts),
// the ink on each page, and the stroke in progress.
//
// One canvas over the whole stage shows the stroke in progress. WHY: the saved
// ink of a page is drawn again only when it changes, and each frame of a
// stroke draws only that one stroke (the iPad mini 5 is slow).
//
// A stroke names its page by the key of the page array (pages/page-id.ts), and
// its points are in the coordinates of the unrotated page. A rotated page
// shows them turned. The stroke then lands at the same place of the page on
// every device.

export interface PdfViewOptions {
  fileId: string
  title: string
  ink: InkDoc
  pageList: PageList
  pool: PdfPool
  device: string
  tools: ToolPrefs
  // Lock and the hidden toolbar, the same for every PDF on this device.
  viewState: ViewState
  // The sync status, shown in the toolbar.
  statusElement?: HTMLElement
  onBack(): void
  onError(message: string): void
  onViewState(state: ViewState): void
  // A local change of the document: a stroke, an erase, a page action, an undo
  // or a redo. The library keeps the time of the last change
  // (library/change-stamp.ts).
  onInkChange(): void
}

export class PdfView implements ViewInputHost {
  readonly element: HTMLElement
  readonly scroller: HTMLElement
  private readonly column: PageColumn
  private readonly liveCanvas: HTMLCanvasElement
  private readonly toolbar: Toolbar
  private readonly live = new LiveStroke()
  private readonly input: ViewInput
  private readonly cleanups: (() => void)[] = []
  private liveFrame = 0
  private eraserLast: { key: string; x: number; y: number } | null = null
  private remoteLive: { strokes(): RemoteLiveStroke[] } | null = null
  private viewState: ViewState
  private readonly showBarButton: HTMLButtonElement

  constructor(private readonly options: PdfViewOptions) {
    const view = document.createElement("section")
    view.className = "pdf-view"
    view.dataset["fileId"] = options.fileId
    this.viewState = { ...options.viewState }
    this.toolbar = new Toolbar(
      options.tools,
      this.viewState.locked,
      {
        back: () => options.onBack(),
        change: (prefs) => saveToolPrefs(prefs),
        undo: () => this.undo(),
        redo: () => this.redo(),
        fitWidth: () => this.column.fitWidth(),
        lock: (locked) => this.setViewState({ ...this.viewState, locked }),
        hide: () => this.setViewState({ ...this.viewState, toolbarHidden: true }),
      },
      options.statusElement,
    )
    this.column = new PageColumn({
      fileId: options.fileId,
      ink: options.ink,
      pageList: options.pageList,
      pool: options.pool,
      events: {
        zoomed: (zoom, scale) => {
          this.element.dataset["zoom"] = zoom.toFixed(3)
          this.toolbar.setZoom(zoom)
          this.toolbar.setScale(scale)
        },
        moved: () => {
          // WHY: the live canvas does not scroll. A remote live stroke must move.
          if (this.remoteLive && this.remoteLive.strokes().length > 0) this.scheduleLivePaint()
        },
        resized: () => {
          this.sizeLiveCanvas()
          this.scheduleLivePaint()
        },
        position: () => undefined,
        inkChanged: () => undefined,
        pagesChanged: () => this.scheduleLivePaint(),
        error: (message) => options.onError(message),
      },
    })
    this.scroller = this.column.scroller
    const stage = document.createElement("div")
    stage.className = "stage"
    this.liveCanvas = document.createElement("canvas")
    this.liveCanvas.className = "live-ink"
    // WHY outside the scroller: a tap on this button never reaches the input
    // of the page, so it never draws.
    this.showBarButton = document.createElement("button")
    this.showBarButton.type = "button"
    this.showBarButton.className = "show-bar"
    this.showBarButton.title = "Show the toolbar"
    this.showBarButton.setAttribute("aria-label", "Show the toolbar")
    this.showBarButton.dataset["action"] = "show-toolbar"
    this.showBarButton.append(icon("down"))
    this.showBarButton.addEventListener("click", () => {
      this.showBarButton.blur()
      this.setViewState({ ...this.viewState, toolbarHidden: false })
    })
    stage.append(this.scroller, this.liveCanvas, this.showBarButton)
    view.append(this.toolbar.element, stage)
    this.element = view
    this.paintViewState()

    const um = options.ink.undoManager
    const history = (): void => this.toolbar.setHistory(um.canUndo(), um.canRedo())
    um.on("stack-item-added", history)
    um.on("stack-item-popped", history)
    um.on("stack-cleared", history)
    this.cleanups.push(() => {
      um.off("stack-item-added", history)
      um.off("stack-item-popped", history)
      um.off("stack-cleared", history)
    })
    history()

    this.input = new ViewInput(this)
  }

  // Call after the element is in the document.
  start(): void {
    this.column.start()
    this.sizeLiveCanvas()
  }

  destroy(): void {
    this.column.destroy()
    this.input.destroy()
    for (const cleanup of this.cleanups) cleanup()
    cancelAnimationFrame(this.liveFrame)
  }

  // The bytes of a PDF arrived: pages that waited for them render now.
  bytesArrived(): void {
    this.column.retryMissing()
  }

  // ---- Lock and the hidden toolbar ------------------------------------------

  locked(): boolean {
    return this.viewState.locked
  }

  private setViewState(state: ViewState): void {
    this.viewState = state
    if (state.locked) this.drawCancel()
    this.paintViewState()
    this.options.onViewState(state)
  }

  private paintViewState(): void {
    this.element.dataset["locked"] = String(this.viewState.locked)
    this.element.classList.toggle("bar-hidden", this.viewState.toolbarHidden)
    this.toolbar.element.hidden = this.viewState.toolbarHidden
    this.showBarButton.hidden = !this.viewState.toolbarHidden
  }

  // ---- Zoom ----------------------------------------------------------------

  zoom(): number {
    return this.column.zoom
  }

  zoomTo(zoom: number, clientX: number, clientY: number): void {
    this.column.zoomTo(zoom, clientX, clientY)
  }

  zoomEnd(): void {
    this.column.zoomEnd()
  }

  // ---- Drawing ----------------------------------------------------------------

  drawStart(event: PointerEvent): boolean {
    if (this.viewState.locked) return false
    const point = this.column.pagePoint(event.clientX, event.clientY)
    if (!point?.inside) return false
    const prefs = this.toolbar.current
    this.options.ink.endStep()
    if (prefs.tool === "eraser") {
      this.eraserLast = { key: point.key, x: point.x, y: point.y }
      this.erase(point.key, point.x, point.y, point.x, point.y)
      return true
    }
    const pick = prefs[prefs.tool]
    this.live.start({ id: randomId(), page: point.key, tool: prefs.tool, color: pick.color, width: pick.width })
    this.live.add([point.x, point.y])
    this.scheduleLivePaint()
    return true
  }

  drawMove(events: PointerEvent[], predicted: PointerEvent[]): void {
    if (this.eraserLast) {
      for (const e of events) {
        const point = this.column.pagePoint(e.clientX, e.clientY)
        if (!point) continue
        const last = this.eraserLast
        // A move onto another page starts a new sweep there.
        const from = last.key === point.key ? last : point
        this.erase(point.key, from.x, from.y, point.x, point.y)
        this.eraserLast = { key: point.key, x: point.x, y: point.y }
      }
      return
    }
    const info = this.live.info
    if (!info) return
    // WHY: another device can delete the page during a stroke. The stroke
    // then keeps its points, and the ink array keeps the stroke.
    const index = this.column.indexOfKey(info.page)
    if (index < 0) return
    const added: FlatPoints = []
    for (const e of events) {
      const point = this.column.pagePoint(e.clientX, e.clientY, index)
      if (point) added.push(point.x, point.y)
    }
    this.live.add(added)
    const ahead: FlatPoints = []
    for (const e of predicted) {
      const point = this.column.pagePoint(e.clientX, e.clientY, index)
      if (point) ahead.push(point.x, point.y)
    }
    this.live.predicted = ahead
    this.scheduleLivePaint()
  }

  drawEnd(event: PointerEvent | null): void {
    if (this.eraserLast) {
      this.eraserLast = null
      this.options.ink.endStep()
      return
    }
    const info = this.live.info
    if (info && event) {
      const index = this.column.indexOfKey(info.page)
      const point = index < 0 ? null : this.column.pagePoint(event.clientX, event.clientY, index)
      if (point) this.live.add([point.x, point.y])
    }
    const result = this.live.end()
    this.scheduleLivePaint()
    if (!result || result.points.length === 0) return
    const { info: start, points } = result
    this.options.ink.addStroke(start.page, makeStroke({ id: start.id, tool: start.tool, color: start.color, width: start.width, points, device: this.options.device, time: Date.now() }))
    this.options.ink.endStep()
    this.options.onInkChange()
  }

  drawCancel(): void {
    this.eraserLast = null
    this.live.cancel()
    this.options.ink.endStep()
    this.scheduleLivePaint()
  }

  private erase(key: string, ax: number, ay: number, bx: number, by: number): void {
    // WHY screen pixels: the eraser stays the same size on the screen at every zoom.
    const sweep: EraserSweep = { ax, ay, bx, by, radius: this.toolbar.current.eraserSize / this.column.layout.scale }
    const count = this.toolbar.current.eraserMode === "whole" ? this.options.ink.eraseWhole(key, sweep) : this.options.ink.erasePart(key, sweep)
    if (count > 0) this.options.onInkChange()
  }

  // ---- Live strokes ---------------------------------------------------------

  // The stroke in progress of this view, for sync/live-share.ts.
  get liveStroke(): LiveStroke {
    return this.live
  }

  // The live strokes of the other devices. The view draws them over the pages.
  setRemoteLive(source: { strokes(): RemoteLiveStroke[] }): void {
    this.remoteLive = source
    this.scheduleLivePaint()
  }

  repaintLive(): void {
    this.scheduleLivePaint()
  }

  private sizeLiveCanvas(): void {
    const dpr = window.devicePixelRatio || 1
    const box = this.liveCanvas.getBoundingClientRect()
    this.liveCanvas.width = Math.round(box.width * dpr)
    this.liveCanvas.height = Math.round(box.height * dpr)
  }

  private scheduleLivePaint(): void {
    if (this.liveFrame) return
    this.liveFrame = requestAnimationFrame(() => {
      this.liveFrame = 0
      this.paintLiveStroke()
    })
  }

  private paintLiveStroke(): void {
    const ctx = this.liveCanvas.getContext("2d")
    if (!ctx) return
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, this.liveCanvas.width, this.liveCanvas.height)
    const dpr = window.devicePixelRatio || 1
    const layout = this.column.layout
    const s = layout.scale * dpr
    const paint = (key: string, points: FlatPoints, width: number, color: string, highlighter: boolean): void => {
      const index = this.column.indexOfKey(key)
      const rect = layout.pages[index]
      const entry = this.column.surfaceAt(index)?.entry
      if (!rect || !entry || points.length === 0) return
      // The points are in the unrotated page. The matrix turns them to the page as shown.
      const [a, b, c, d, e, f] = rotationMatrix(entry.rotation, { width: entry.width, height: entry.height })
      ctx.setTransform(s * a, s * b, s * c, s * d, s * e + (rect.x - this.scroller.scrollLeft) * dpr, s * f + (rect.y - this.scroller.scrollTop) * dpr)
      paintLive(ctx, points, width, color, highlighter)
    }
    const remote = this.remoteLive?.strokes() ?? []
    // WHY the data field: the browser check reads it to find a remote stroke.
    this.liveCanvas.dataset["remote"] = String(remote.length)
    for (const stroke of remote) paint(stroke.page, stroke.points, stroke.width, stroke.color, stroke.tool === "highlighter")
    const info = this.live.info
    if (info) paint(info.page, [...this.live.points, ...this.live.predicted], info.width, info.color, info.tool === "highlighter")
  }

  // ---- Undo -------------------------------------------------------------------

  // Lock stops undo and redo too: the buttons hide, and the two-finger taps
  // and Cmd+Z do nothing (Q-A 7.4 line 2).
  undo(): void {
    if (this.live.active || this.eraserLast || this.viewState.locked) return
    if (this.options.ink.undoManager.undo()) this.options.onInkChange()
    this.options.ink.endStep()
  }

  redo(): void {
    if (this.live.active || this.eraserLast || this.viewState.locked) return
    if (this.options.ink.undoManager.redo()) this.options.onInkChange()
    this.options.ink.endStep()
  }
}
