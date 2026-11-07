import { icon } from "../app/icons"
import { saveToolPrefs, loadViewPrefs, saveViewPrefs, type ToolPrefs, type ViewState } from "../app/prefs"
import type { EraserSweep } from "../ink/eraser"
import type { InkDoc } from "../ink/ink-doc"
import { LiveStroke } from "../ink/live-stroke"
import type { FlatPoints } from "../ink/point-codec"
import { makeStroke, randomId } from "../ink/stroke-model"
import type { RemoteLiveStroke } from "../sync/live-message"
import { paintLive, paintStrokes } from "./ink-paint"
import { canvasScale, clampZoom, fitWidthScale, layoutPages, pageAt, pagesToRender, type Layout } from "./layout"
import type { OpenPdf } from "./pdf-document"
import { Toolbar } from "./toolbar"
import { ViewInput, type ViewInputHost } from "./view-input"

// The PDF view: the pages in one vertical scroll, the ink on each page, and
// the stroke in progress.
//
// Each page has two canvases: the PDF page and the saved ink. One more canvas
// over the whole view shows the stroke in progress. WHY: the saved ink of a
// page is drawn again only when it changes, and each frame of a stroke draws
// only that one stroke (the iPad mini 5 is slow).
//
// Only the visible pages and one page before and after have canvases. The
// others get a size of 0, which frees their memory.

// A stroke starts only on a page or this close to it, in CSS pixels.
const PAGE_EDGE_PX = 24

interface PageView {
  el: HTMLElement
  pdfCanvas: HTMLCanvasElement
  inkCanvas: HTMLCanvasElement
  pixelsPerUnit: number // of the canvases now, 0 when freed
  token: number // the newest render of this page
}

export interface PdfViewOptions {
  fileId: string
  title: string
  pdf: OpenPdf
  ink: InkDoc
  device: string
  tools: ToolPrefs
  // Lock and the hidden toolbar, the same for every PDF on this device.
  viewState: ViewState
  // The sync status, shown in the toolbar.
  statusElement?: HTMLElement
  onBack(): void
  onError(message: string): void
  onViewState(state: ViewState): void
  // A local ink change: a stroke, an erase, an undo or a redo. The library
  // keeps the time of the last change (library/change-stamp.ts).
  onInkChange(): void
}

export class PdfView implements ViewInputHost {
  readonly element: HTMLElement
  readonly scroller: HTMLElement
  private readonly content: HTMLElement
  private readonly liveCanvas: HTMLCanvasElement
  private readonly toolbar: Toolbar
  private readonly pages: PageView[] = []
  private readonly live = new LiveStroke()
  private readonly input: ViewInput
  private readonly cleanups: (() => void)[] = []
  private layout: Layout = { scale: 1, contentWidth: 0, contentHeight: 0, pages: [] }
  private zoomValue = 1
  private zooming = false
  private updateFrame = 0
  private liveFrame = 0
  private saveTimer = 0
  private eraserLast: { page: number; x: number; y: number } | null = null
  private renderErrorShown = false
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
        fitWidth: () => this.fitWidth(),
        lock: (locked) => this.setViewState({ ...this.viewState, locked }),
        hide: () => this.setViewState({ ...this.viewState, toolbarHidden: true }),
      },
      options.statusElement,
    )
    const stage = document.createElement("div")
    stage.className = "stage"
    this.scroller = document.createElement("div")
    this.scroller.className = "scroller"
    this.content = document.createElement("div")
    this.content.className = "content"
    this.scroller.append(this.content)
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

    options.pdf.sizes.forEach((_size, index) => {
      const el = document.createElement("div")
      el.className = "page"
      el.dataset["page"] = String(index + 1)
      const pdfCanvas = document.createElement("canvas")
      pdfCanvas.className = "page-pdf"
      const inkCanvas = document.createElement("canvas")
      inkCanvas.className = "page-ink"
      el.append(pdfCanvas, inkCanvas)
      this.content.append(el)
      this.pages.push({ el, pdfCanvas, inkCanvas, pixelsPerUnit: 0, token: 0 })
      const array = options.ink.page(index + 1)
      const observer = (): void => this.inkChanged(index)
      array.observe(observer)
      this.cleanups.push(() => array.unobserve(observer))
      this.updateStrokeCount(index)
    })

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
    const onScroll = (): void => {
      this.scheduleUpdate()
      this.scheduleSave()
      // WHY: the live canvas does not scroll. A remote live stroke must move.
      if (this.remoteLive && this.remoteLive.strokes().length > 0) this.scheduleLivePaint()
    }
    this.scroller.addEventListener("scroll", onScroll, { passive: true })
    this.cleanups.push(() => this.scroller.removeEventListener("scroll", onScroll))
    const resize = new ResizeObserver(() => this.onResize())
    resize.observe(stage)
    this.cleanups.push(() => resize.disconnect())
  }

  // Call after the element is in the document.
  start(): void {
    const saved = loadViewPrefs(this.options.fileId)
    this.zoomValue = clampZoom(saved?.zoom ?? 1)
    this.applyLayout()
    this.restorePosition(saved?.page ?? 0, saved?.offset ?? 0)
    this.toolbar.setZoom(this.zoomValue)
    this.sizeLiveCanvas()
    this.scheduleUpdate()
  }

  destroy(): void {
    this.savePosition()
    this.input.destroy()
    for (const cleanup of this.cleanups) cleanup()
    cancelAnimationFrame(this.updateFrame)
    cancelAnimationFrame(this.liveFrame)
    clearTimeout(this.saveTimer)
    for (const page of this.pages) this.freePage(page)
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

  // ---- Layout and zoom ----------------------------------------------------

  private viewWidth(): number {
    return Math.max(1, this.scroller.clientWidth)
  }

  private applyLayout(): void {
    const scale = fitWidthScale(this.options.pdf.sizes, this.viewWidth()) * this.zoomValue
    this.layout = layoutPages(this.options.pdf.sizes, scale, this.viewWidth())
    this.content.style.width = `${this.layout.contentWidth}px`
    this.content.style.height = `${this.layout.contentHeight}px`
    this.layout.pages.forEach((rect, index) => {
      const style = (this.pages[index] as PageView).el.style
      style.left = `${rect.x}px`
      style.top = `${rect.y}px`
      style.width = `${rect.width}px`
      style.height = `${rect.height}px`
    })
    this.element.dataset["zoom"] = this.zoomValue.toFixed(3)
    this.toolbar.setScale(this.layout.scale)
  }

  zoom(): number {
    return this.zoomValue
  }

  // Zooms so that the point under the client position stays in place.
  zoomTo(zoom: number, clientX: number, clientY: number): void {
    const next = clampZoom(zoom)
    if (Math.abs(next - this.zoomValue) < 1e-4) return
    const box = this.scroller.getBoundingClientRect()
    const vx = clientX - box.left
    const vy = clientY - box.top
    const cx = this.scroller.scrollLeft + vx
    const cy = this.scroller.scrollTop + vy
    const index = pageAt(this.layout, cx, cy)
    const before = this.layout.pages[index]
    if (!before) return
    const u = (cx - before.x) / this.layout.scale
    const v = (cy - before.y) / this.layout.scale
    this.zoomValue = next
    this.zooming = true
    this.applyLayout()
    const after = this.layout.pages[index] as { x: number; y: number }
    this.scroller.scrollLeft = after.x + u * this.layout.scale - vx
    this.scroller.scrollTop = after.y + v * this.layout.scale - vy
    this.toolbar.setZoom(this.zoomValue)
    this.scheduleUpdate()
  }

  // The end of a pinch or a wheel zoom: render the pages at the new scale.
  zoomEnd(): void {
    this.zooming = false
    this.scheduleUpdate()
    this.scheduleSave()
  }

  private fitWidth(): void {
    const { page, offset } = this.position()
    this.zoomValue = 1
    this.applyLayout()
    this.restorePosition(page, offset)
    this.toolbar.setZoom(1)
    this.scheduleUpdate()
    this.scheduleSave()
  }

  private onResize(): void {
    const { page, offset } = this.position()
    this.applyLayout()
    this.restorePosition(page, offset)
    this.sizeLiveCanvas()
    this.scheduleUpdate()
  }

  // The page at the top of the view, and how far the view is into it.
  private position(): { page: number; offset: number } {
    const top = this.scroller.scrollTop
    const index = Math.max(
      0,
      this.layout.pages.findIndex((rect) => rect.y + rect.height > top),
    )
    const rect = this.layout.pages[index]
    if (!rect) return { page: 0, offset: 0 }
    return { page: index, offset: Math.min(1, Math.max(0, (top - rect.y) / rect.height)) }
  }

  private restorePosition(page: number, offset: number): void {
    const rect = this.layout.pages[Math.min(page, this.layout.pages.length - 1)]
    if (!rect) return
    this.scroller.scrollTop = offset > 0 ? rect.y + offset * rect.height : Math.max(0, rect.y - this.layout.pages[0]!.y)
    this.scroller.scrollLeft = (this.layout.contentWidth - this.scroller.clientWidth) / 2
  }

  private scheduleSave(): void {
    clearTimeout(this.saveTimer)
    this.saveTimer = window.setTimeout(() => this.savePosition(), 300)
  }

  private savePosition(): void {
    if (this.layout.pages.length === 0) return
    saveViewPrefs(this.options.fileId, { ...this.position(), zoom: this.zoomValue })
  }

  // ---- Rendering --------------------------------------------------------------

  private scheduleUpdate(): void {
    if (this.updateFrame) return
    this.updateFrame = requestAnimationFrame(() => {
      this.updateFrame = 0
      this.update()
    })
  }

  private update(): void {
    const top = this.scroller.scrollTop
    const wanted = new Set(pagesToRender(this.layout, top, top + this.scroller.clientHeight))
    this.pages.forEach((page, index) => {
      if (!wanted.has(index)) {
        this.freePage(page)
        return
      }
      if (this.zooming) return
      const size = this.options.pdf.sizes[index] as { width: number; height: number }
      const pixelsPerUnit = canvasScale(size, this.layout.scale, window.devicePixelRatio || 1)
      if (Math.abs(pixelsPerUnit - page.pixelsPerUnit) > 1e-3) void this.renderPage(index, pixelsPerUnit)
    })
  }

  private freePage(page: PageView): void {
    if (page.pixelsPerUnit === 0) return
    page.token += 1
    page.pixelsPerUnit = 0
    for (const canvas of [page.pdfCanvas, page.inkCanvas]) {
      canvas.width = 0
      canvas.height = 0
    }
    delete page.el.dataset["rendered"]
  }

  // WHY a new canvas: a render into the shown canvas makes it blank until
  // pdf.js ends. The old canvas stays until the new one is ready.
  private async renderPage(index: number, pixelsPerUnit: number): Promise<void> {
    const page = this.pages[index] as PageView
    const token = ++page.token
    const size = this.options.pdf.sizes[index] as { width: number; height: number }
    const canvas = document.createElement("canvas")
    canvas.className = "page-pdf"
    canvas.width = Math.max(1, Math.floor(size.width * pixelsPerUnit))
    canvas.height = Math.max(1, Math.floor(size.height * pixelsPerUnit))
    try {
      const done = await this.options.pdf.renderPage(index, canvas, pixelsPerUnit)
      if (!done || token !== page.token) {
        canvas.width = 0
        canvas.height = 0
        return
      }
    } catch (error) {
      if (!this.renderErrorShown) {
        this.renderErrorShown = true
        this.options.onError(`Page ${index + 1} did not render: ${error instanceof Error ? error.message : String(error)}`)
      }
      return
    }
    const old = page.pdfCanvas
    page.el.replaceChild(canvas, old)
    old.width = 0
    old.height = 0
    page.pdfCanvas = canvas
    page.pixelsPerUnit = pixelsPerUnit
    page.inkCanvas.width = canvas.width
    page.inkCanvas.height = canvas.height
    this.paintInk(index)
    page.el.dataset["rendered"] = "1"
  }

  private paintInk(index: number): void {
    const page = this.pages[index] as PageView
    if (page.pixelsPerUnit === 0) return
    paintStrokes(page.inkCanvas, this.options.ink.strokes(index + 1), page.pixelsPerUnit)
  }

  private updateStrokeCount(index: number): void {
    ;(this.pages[index] as PageView).el.dataset["strokes"] = String(this.options.ink.strokes(index + 1).length)
  }

  private inkChanged(index: number): void {
    this.updateStrokeCount(index)
    this.paintInk(index)
  }

  // ---- Drawing ----------------------------------------------------------------

  // The page under a client point, and the point in page units.
  private pagePoint(clientX: number, clientY: number, pageIndex?: number): { index: number; x: number; y: number; inside: boolean } {
    const box = this.scroller.getBoundingClientRect()
    const cx = this.scroller.scrollLeft + clientX - box.left
    const cy = this.scroller.scrollTop + clientY - box.top
    const index = pageIndex ?? pageAt(this.layout, cx, cy)
    const rect = this.layout.pages[index] as { x: number; y: number; width: number; height: number }
    const inside = cx >= rect.x - PAGE_EDGE_PX && cx <= rect.x + rect.width + PAGE_EDGE_PX && cy >= rect.y - PAGE_EDGE_PX && cy <= rect.y + rect.height + PAGE_EDGE_PX
    return { index, x: (cx - rect.x) / this.layout.scale, y: (cy - rect.y) / this.layout.scale, inside }
  }

  drawStart(event: PointerEvent): boolean {
    if (this.layout.pages.length === 0 || this.viewState.locked) return false
    const point = this.pagePoint(event.clientX, event.clientY)
    if (!point.inside) return false
    const prefs = this.toolbar.current
    this.options.ink.endStep()
    if (prefs.tool === "eraser") {
      this.eraserLast = { page: point.index, x: point.x, y: point.y }
      this.erase(point.index, point.x, point.y, point.x, point.y)
      return true
    }
    const pick = prefs[prefs.tool]
    this.live.start({ id: randomId(), page: point.index + 1, tool: prefs.tool, color: pick.color, width: pick.width })
    this.live.add([point.x, point.y])
    this.scheduleLivePaint()
    return true
  }

  drawMove(events: PointerEvent[], predicted: PointerEvent[]): void {
    if (this.eraserLast) {
      for (const e of events) {
        const point = this.pagePoint(e.clientX, e.clientY)
        const last = this.eraserLast
        // A move onto another page starts a new sweep there.
        const from = last.page === point.index ? last : point
        this.erase(point.index, from.x, from.y, point.x, point.y)
        this.eraserLast = { page: point.index, x: point.x, y: point.y }
      }
      return
    }
    const info = this.live.info
    if (!info) return
    const added: FlatPoints = []
    for (const e of events) {
      const point = this.pagePoint(e.clientX, e.clientY, info.page - 1)
      added.push(point.x, point.y)
    }
    this.live.add(added)
    const ahead: FlatPoints = []
    for (const e of predicted) {
      const point = this.pagePoint(e.clientX, e.clientY, info.page - 1)
      ahead.push(point.x, point.y)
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
      const point = this.pagePoint(event.clientX, event.clientY, info.page - 1)
      this.live.add([point.x, point.y])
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

  private erase(index: number, ax: number, ay: number, bx: number, by: number): void {
    // WHY screen pixels: the eraser stays the same size on the screen at every zoom.
    const sweep: EraserSweep = { ax, ay, bx, by, radius: this.toolbar.current.eraserSize / this.layout.scale }
    const count = this.toolbar.current.eraserMode === "whole" ? this.options.ink.eraseWhole(index + 1, sweep) : this.options.ink.erasePart(index + 1, sweep)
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
    const s = this.layout.scale * dpr
    const paint = (page: number, points: FlatPoints, width: number, color: string, highlighter: boolean): void => {
      const rect = this.layout.pages[page - 1]
      if (!rect || points.length === 0) return
      ctx.setTransform(s, 0, 0, s, (rect.x - this.scroller.scrollLeft) * dpr, (rect.y - this.scroller.scrollTop) * dpr)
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
