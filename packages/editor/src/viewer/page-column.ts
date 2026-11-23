import { clientLog } from "../app/client-log-setup"
import { loadViewPrefs, saveViewPrefs } from "../app/prefs"
import type { InkDoc } from "../ink/ink-doc"
import { entryShownSize, type PageEntry } from "../pages/page-model"
import type { PageList } from "../pages/page-list"
import { unrotatePoint } from "../pages/rotation"
import { canvasBudget, chooseWithinBudget, type PageCandidate } from "./canvas-budget"
import { canvasScale, clampZoom, fitWidthScale, layoutPages, pageAt, pagesInView, pagesToRender, PAGE_MARGIN, type Layout } from "./layout"
import { PageSurface } from "./page-surface"
import { pinchFrame, type PinchFrame, type PinchStart, type PinchView } from "./pinch-frame"
import { needsRender } from "./render-plan"
import type { PdfPool } from "./pdf-pool"
import { canvasPixels } from "./render-page"
import { detailRect } from "./detail-rect"
import { nearestPages } from "./pinch-policy"
import { FitReturn, fitLogText } from "./fit-return"
import { anchorAt, topFor } from "./page-anchor"

// The column of pages in the PDF view: the scroll box, one surface for each
// page of the page list, the layout, the zoom and the rendering.
//
// WHY it follows the page list by page id: a page that another device adds,
// moves, rotates or deletes changes the column at once. A page that stays keeps
// its canvases. The view stays at the same page, not at the same scroll offset.
//
// Only the visible pages and one page before and after have canvases.

// A stroke starts only on a page or this close to it, in CSS pixels.
const PAGE_EDGE_PX = 24
// The longest time that a zoom can stay open with no zoom step.
const ZOOM_END_MS = 3000

export interface ColumnEvents {
  // The zoom or the scale changed.
  zoomed(zoom: number, scale: number, canReturn: boolean): void
  // The scroll box scrolled or the layout changed: the live canvas moves.
  moved(): void
  // The layout or the size of the view changed.
  resized(): void
  // A pinch or a wheel zoom starts (true) or ends (false). While it runs, the
  // pages are one scaled picture and the overlays on top of them must hide.
  pinch(active: boolean): void
  // The page at the reading line of the view changed.
  position(index: number): void
  // The saved ink of a page changed (a local or a remote change).
  inkChanged(surface: PageSurface): void
  // The page list changed.
  pagesChanged(): void
  error(message: string): void
}

export interface ColumnOptions {
  fileId: string
  ink: InkDoc
  pageList: PageList
  pool: PdfPool
  events: ColumnEvents
}

// A point on a page, in the coordinates of the unrotated page.
export interface PagePoint {
  index: number
  key: string
  x: number
  y: number
  inside: boolean
}

// A pinch or a wheel zoom that is on (see pinch-frame.ts).
interface PinchRun {
  start: PinchStart
  view: PinchView
  // The left and top of the scroll box on the screen.
  left: number
  top: number
  // The zoom that the fingers ask for, and where they are in the scroll box.
  zoom: number
  holdX: number
  holdY: number
}

export class PageColumn {
  readonly scroller: HTMLElement
  private readonly content: HTMLElement
  private surfaces: PageSurface[] = []
  private readonly byId = new Map<string, PageSurface>()
  private layoutValue: Layout = { scale: 1, contentWidth: 0, contentHeight: 0, pages: [] }
  private zoomValue = 1
  private run: PinchRun | null = null
  private zooming = false
  private zoomEndTimer = 0
  private updateFrame = 0
  private saveTimer = 0
  private detailTimer = 0
  private renderErrorShown = false
  private lastIndex = -1
  private renderPriority: number | null = null
  private readonly fitReturn = new FitReturn()
  private priorityBusy = false
  private sharpRun: { text: string; lift: number; timer: number } | null = null
  private readonly cleanups: (() => void)[] = []

  constructor(private readonly options: ColumnOptions) {
    // A new worker: pages that failed get one more try without a tap.
    this.cleanups.push(
      options.pool.onRestart(() => {
        for (const surface of this.surfaces) surface.clearFailure()
        this.scheduleUpdate()
      }),
    )
    // WHY: iOS can drop the pixels of a canvas when the app goes to the
    // background or under memory pressure. The page then comes back empty.
    const onShown = (): void => {
      if (document.visibilityState === "visible") this.recheckPixels("the page came back")
    }
    document.addEventListener("visibilitychange", onShown)
    window.addEventListener("pageshow", onShown)
    this.cleanups.push(() => {
      document.removeEventListener("visibilitychange", onShown)
      window.removeEventListener("pageshow", onShown)
    })
    this.scroller = document.createElement("div")
    this.scroller.className = "scroller"
    this.content = document.createElement("div")
    this.content.className = "content"
    this.scroller.append(this.content)
    this.cleanups.push(options.pageList.onChange(() => this.reconcile()))
    const onScroll = (): void => {
      this.scheduleDetail()
      this.scheduleUpdate()
      this.scheduleSave()
      this.checkPosition()
      options.events.moved()
    }
    this.scroller.addEventListener("scroll", onScroll, { passive: true })
    this.cleanups.push(() => this.scroller.removeEventListener("scroll", onScroll))
    const resize = new ResizeObserver(() => this.onResize())
    resize.observe(this.scroller)
    this.cleanups.push(() => resize.disconnect())
  }

  // Call after the element is in the document.
  start(): void {
    const saved = loadViewPrefs(this.options.fileId)
    this.zoomValue = clampZoom(saved?.zoom ?? 1)
    this.reconcile(false)
    this.restorePosition(saved?.page ?? 0, saved?.offset ?? 0)
    this.options.events.zoomed(this.zoomValue, this.layoutValue.scale, this.fitReturn.available)
    this.scheduleUpdate()
    this.checkPosition()
  }

  destroy(): void {
    this.finishSharp(null)
    this.savePosition()
    for (const cleanup of this.cleanups) cleanup()
    cancelAnimationFrame(this.updateFrame)
    clearTimeout(this.saveTimer)
    clearTimeout(this.zoomEndTimer)
    clearTimeout(this.detailTimer)
    for (const surface of this.surfaces) surface.destroy()
  }

  // ---- Reading ------------------------------------------------------------------

  get layout(): Layout {
    return this.layoutValue
  }

  // The zoom that the user asks for. During a pinch it is ahead of the layout.
  get zoom(): number {
    return this.run?.zoom ?? this.zoomValue
  }

  // True while a pinch or a wheel zoom shows the pages as one picture.
  get pinching(): boolean {
    return this.run !== null
  }

  entries(): PageEntry[] {
    return this.surfaces.map((surface) => surface.entry)
  }

  surfaceAt(index: number): PageSurface | null {
    return this.surfaces[index] ?? null
  }

  surfaceById(id: string): PageSurface | null {
    return this.byId.get(id) ?? null
  }

  indexOfKey(key: string): number {
    return this.surfaces.findIndex((surface) => surface.entry.inkKey === key)
  }

  indexOfId(id: string): number {
    return this.surfaces.findIndex((surface) => surface.entry.id === id)
  }

  // ---- The page list --------------------------------------------------------------

  private reconcile(keepPlace = true): void {
    // WHY: the page list changes the layout. A pinch in the air ends first.
    this.commitPinch()
    const anchor = keepPlace ? this.position() : null
    const entries = this.options.pageList.entries()
    const next: PageSurface[] = []
    const seen = new Set<string>()
    for (const entry of entries) {
      let surface = this.byId.get(entry.id)
      if (surface) {
        surface.setEntry(entry)
      } else {
        surface = new PageSurface(
          entry,
          this.options.ink,
          (changed) => this.options.events.inkChanged(changed),
          (tapped) => this.retryPage(tapped),
        )
        this.byId.set(entry.id, surface)
        this.content.append(surface.el)
      }
      next.push(surface)
      seen.add(entry.id)
    }
    for (const [id, surface] of this.byId) {
      if (seen.has(id)) continue
      surface.destroy()
      surface.el.remove()
      this.byId.delete(id)
    }
    this.surfaces = next
    next.forEach((surface, index) => {
      surface.el.dataset["page"] = String(index + 1)
    })
    this.applyLayout()
    if (anchor) this.restoreAnchor(anchor)
    this.scheduleUpdate()
    this.lastIndex = -1
    this.checkPosition()
    this.options.events.pagesChanged()
  }

  // ---- Layout and zoom ----------------------------------------------------------------

  private viewWidth(): number {
    return Math.max(1, this.scroller.clientWidth)
  }

  private sizes(): { width: number; height: number }[] {
    return this.surfaces.map((surface) => entryShownSize(surface.entry))
  }

  private applyLayout(): void {
    this.surfaces.forEach((surface) => surface.detail.free())
    const sizes = this.sizes()
    const scale = fitWidthScale(sizes, this.viewWidth()) * this.zoomValue
    this.layoutValue = layoutPages(sizes, scale, this.viewWidth())
    this.content.style.width = `${this.layoutValue.contentWidth}px`
    this.content.style.height = `${this.layoutValue.contentHeight}px`
    this.layoutValue.pages.forEach((rect, index) => {
      const style = (this.surfaces[index] as PageSurface).el.style
      style.left = `${rect.x}px`
      style.top = `${rect.y}px`
      style.width = `${rect.width}px`
      style.height = `${rect.height}px`
    })
    this.options.events.zoomed(this.zoomValue, scale, this.fitReturn.available)
    this.options.events.resized()
    this.scheduleDetail()
  }

  // Zooms so that the point under the fingers (the client position) stays in
  // place. The call moves a picture of the pages. It does no layout.
  //
  // WHY a transform (Q-A 18.6 "The two-finger zoom on ipad is a bit weird
  // (stuttering)", Q-A 19.2 line 7): a layout at each finger move costs too
  // much on the iPad mini 5. The layout happens once, in commitPinch.
  zoomTo(zoom: number, clientX: number, clientY: number): void {
    if (this.layoutValue.pages.length === 0) return
    let run = this.run
    if (!run) run = this.beginPinch(clientX, clientY)
    run.zoom = clampZoom(zoom)
    if (Math.abs(run.zoom - run.start.zoom) >= 1e-4 && this.fitReturn.available) {
      this.fitReturn.clear()
      this.options.events.zoomed(this.zoomValue, this.layoutValue.scale, false)
    }
    run.holdX = clientX - run.left
    run.holdY = clientY - run.top
    // WHY a timer: while `zooming` is true, no page renders. If an input path
    // misses its zoomEnd, the pages stay white (Q-A 15.4, 17.6). The timer
    // ends the zoom after 3 s without a change (Q-A 25.5).
    clearTimeout(this.zoomEndTimer)
    this.zoomEndTimer = window.setTimeout(() => {
      if (this.zooming) this.zoomEnd()
    }, ZOOM_END_MS)
    this.paintPinch(run)
  }

  private beginPinch(clientX: number, clientY: number): PinchRun {
    const box = this.scroller.getBoundingClientRect()
    const view: PinchView = { width: this.viewWidth(), height: this.scroller.clientHeight, scrollLeft: this.scroller.scrollLeft, scrollTop: this.scroller.scrollTop }
    const sizes = this.sizes()
    const run: PinchRun = {
      start: {
        zoom: this.zoomValue,
        fit: fitWidthScale(sizes, view.width),
        widest: Math.max(1, ...sizes.map((size) => size.width)),
        contentWidth: this.layoutValue.contentWidth,
        contentHeight: this.layoutValue.contentHeight,
        anchorX: view.scrollLeft + clientX - box.left,
        anchorY: view.scrollTop + clientY - box.top,
      },
      view,
      left: box.left,
      top: box.top,
      zoom: this.zoomValue,
      holdX: clientX - box.left,
      holdY: clientY - box.top,
    }
    this.run = run
    this.finishSharp(null)
    this.zooming = true
    clearTimeout(this.detailTimer)
    this.surfaces.forEach((surface) => surface.detail.cancel())
    this.content.style.transformOrigin = "0 0"
    this.content.style.willChange = "transform"
    this.options.events.pinch(true)
    return run
  }

  private frameOf(run: PinchRun): PinchFrame {
    return pinchFrame(run.start, run.zoom, run.holdX, run.holdY, run.view)
  }

  private paintPinch(run: PinchRun): void {
    const frame = this.frameOf(run)
    this.content.style.transform = `translate3d(${frame.tx}px, ${frame.ty}px, 0) scale(${frame.factor})`
  }

  // Ends the picture: one layout at the new zoom, then the scroll position
  // that keeps the point under the fingers. The pages render after it.
  private commitPinch(): void {
    const run = this.run
    if (!run) return
    this.run = null
    const frame = this.frameOf(run)
    this.content.style.transform = ""
    this.content.style.transformOrigin = ""
    this.content.style.willChange = ""
    if (Math.abs(run.zoom - this.zoomValue) >= 1e-4) {
      this.zoomValue = run.zoom
      this.applyLayout()
    }
    this.scroller.scrollLeft = frame.scrollLeft
    this.scroller.scrollTop = frame.scrollTop
    this.renderPriority = pageAt(this.layoutValue, frame.scrollLeft + run.holdX, frame.scrollTop + run.holdY)
    const number = (value: number): string => value.toFixed(2)
    // WHY "fling no" is true: a pinch has two fingers, and canFling refuses a glide after two fingers
    // (pinch-policy.ts). A wheel zoom or a trackpad pinch has no touch to glide from (Q-A 2:8.7 line 3).
    const text = `zoom ${number(run.start.zoom)} -> ${number(run.zoom)}, scrollTop ${number(run.view.scrollTop)} -> ${number(this.scroller.scrollTop)}, scrollLeft ${number(run.view.scrollLeft)} -> ${number(this.scroller.scrollLeft)}, fling no`
    this.sharpRun = { text, lift: performance.now(), timer: window.setTimeout(() => this.finishSharp(null), 8000) }
    // WHY: a scroll that does not change fires no scroll event. The overlays
    // must still find their place before they show again.
    this.options.events.moved()
    this.options.events.resized()
    this.options.events.pinch(false)
  }

  // The end of a pinch or a wheel zoom: render the pages at the new scale.
  zoomEnd(): void {
    clearTimeout(this.zoomEndTimer)
    this.commitPinch()
    this.zooming = false
    this.scheduleUpdate()
    this.scheduleDetail()
    this.scheduleSave()
  }

  // WHY the page of now in both taps: the second tap went back to a stored scroll top. After a scroll
  // at the fit zoom that top named another page, and the view jumped (Q-A 2:8.7 line 3). Now the
  // tap keeps the page and the spot that the user looks at, and takes only the old zoom and the old
  // sideways scroll from the memory.
  fitWidth(): void {
    this.zoomEnd()
    const from = this.zoomValue
    const place = this.position()
    const back = this.fitReturn.tap({ zoom: from, left: this.scroller.scrollLeft })
    this.zoomValue = back?.zoom ?? 1
    this.applyLayout()
    this.restoreAnchor(place)
    if (back) this.scroller.scrollLeft = back.left
    const now = this.position()
    clientLog.add("fit", fitLogText(back !== null, from, this.zoomValue, { page: place.index + 1, spot: place.offset }, { page: now.index + 1, spot: now.offset }))
    this.scheduleUpdate()
    this.scheduleDetail()
    this.scheduleSave()
  }

  private resizeHeld = false
  private lastResize = ""

  holdResize(held: boolean): void {
    this.resizeHeld = held
    if (!held) this.onResize()
  }

  private onResize(): void {
    if (this.resizeHeld) return
    const size = `${this.scroller.clientWidth}:${this.scroller.clientHeight}`
    if (size === this.lastResize) return
    this.lastResize = size
    this.commitPinch()
    const place = this.position()
    this.applyLayout()
    this.restoreAnchor(place)
    this.scheduleUpdate()
  }

  // ---- Place in the column -------------------------------------------------------------

  // The page at the top of the view, and how far the view is into it.
  private position(): { index: number; id: string | null; offset: number } {
    const anchor = anchorAt(this.layoutValue.pages, this.scroller.scrollTop)
    if (!anchor) return { index: 0, id: null, offset: 0 }
    return { ...anchor, id: this.surfaces[anchor.index]?.entry.id ?? null }
  }

  private restoreAnchor(place: { index: number; id: string | null; offset: number }): void {
    const byId = place.id === null ? -1 : this.indexOfId(place.id)
    this.restorePosition(byId >= 0 ? byId : place.index, place.offset)
  }

  private restorePosition(index: number, offset: number): void {
    const top = topFor(this.layoutValue.pages, { index, offset }, (y) => this.pageTop(y))
    if (top === null) return
    this.scroller.scrollTop = top
    this.scroller.scrollLeft = (this.layoutValue.contentWidth - this.scroller.clientWidth) / 2
  }

  private pageTop(y: number): number {
    return Math.max(0, y - PAGE_MARGIN * this.layoutValue.scale)
  }

  // Scrolls so that the page is at the top. Returns false for an unknown page.
  goTo(id: string): boolean {
    const index = this.indexOfId(id)
    const rect = this.layoutValue.pages[index]
    if (!rect) return false
    this.scroller.scrollTop = this.pageTop(rect.y)
    return true
  }

  // Scrolls a box on a page, in page units as shown, into the middle of the view.
  // WHY: the search shows the current match.
  revealBox(id: string, x: number, y: number): void {
    const index = this.indexOfId(id)
    const rect = this.layoutValue.pages[index]
    if (!rect) return
    const scale = this.layoutValue.scale
    this.scroller.scrollTop = Math.max(0, rect.y + y * scale - this.scroller.clientHeight * 0.35)
    const left = rect.x + x * scale
    if (left < this.scroller.scrollLeft || left > this.scroller.scrollLeft + this.scroller.clientWidth - 40) this.scroller.scrollLeft = Math.max(0, left - this.scroller.clientWidth * 0.3)
  }

  // The index of the page at the reading line: 30 % down the view.
  currentIndex(): number {
    const y = this.scroller.scrollTop + this.scroller.clientHeight * 0.3
    const rects = this.layoutValue.pages
    for (let i = 0; i < rects.length; i++) {
      const rect = rects[i] as { y: number; height: number }
      if (y < rect.y + rect.height + (12 * this.layoutValue.scale) / 2) return i
    }
    return Math.max(0, rects.length - 1)
  }

  private checkPosition(): void {
    const index = this.currentIndex()
    if (index === this.lastIndex) return
    this.lastIndex = index
    this.options.events.position(index)
  }

  private scheduleSave(): void {
    clearTimeout(this.saveTimer)
    this.saveTimer = window.setTimeout(() => this.savePosition(), 300)
  }

  private savePosition(): void {
    if (this.layoutValue.pages.length === 0) return
    const place = this.position()
    saveViewPrefs(this.options.fileId, { page: place.index, offset: place.offset, zoom: this.zoomValue })
  }

  // ---- Pointer -----------------------------------------------------------------------------

  // The page under a client point, and the point in the coordinates of the
  // unrotated page. `index` fixes the page, for a stroke that stays on one page.
  pagePoint(clientX: number, clientY: number, index?: number): PagePoint | null {
    const box = this.scroller.getBoundingClientRect()
    const cx = this.scroller.scrollLeft + clientX - box.left
    const cy = this.scroller.scrollTop + clientY - box.top
    const at = index ?? pageAt(this.layoutValue, cx, cy)
    const rect = this.layoutValue.pages[at]
    const surface = this.surfaces[at]
    if (!rect || !surface) return null
    const inside = cx >= rect.x - PAGE_EDGE_PX && cx <= rect.x + rect.width + PAGE_EDGE_PX && cy >= rect.y - PAGE_EDGE_PX && cy <= rect.y + rect.height + PAGE_EDGE_PX
    const entry = surface.entry
    const shown = { x: (cx - rect.x) / this.layoutValue.scale, y: (cy - rect.y) / this.layoutValue.scale }
    const p = unrotatePoint(entry.rotation, { width: entry.width, height: entry.height }, shown)
    return { index: at, key: entry.inkKey, x: p.x, y: p.y, inside }
  }

  // ---- Rendering -----------------------------------------------------------------------------

  private finishSharp(ms: number | null): void {
    const run = this.sharpRun
    if (!run) return
    clearTimeout(run.timer)
    this.sharpRun = null
    clientLog.add("pinch", `${run.text}, lift to sharp ${ms === null ? "unavailable" : `${Math.round(ms)} ms`}`)
  }

  scheduleUpdate(): void {
    if (this.updateFrame) return
    this.updateFrame = requestAnimationFrame(() => {
      this.updateFrame = 0
      this.update()
    })
  }

  // The bytes of a PDF arrived: pages that waited for them render now.
  retryMissing(): void {
    for (const surface of this.surfaces) surface.retryMissing()
    this.scheduleUpdate()
  }

  // The page that the user tapped on the note "Page did not load".
  private retryPage(surface: PageSurface): void {
    clientLog.add("retry-tap", `page ${this.surfaces.indexOf(surface) + 1}`)
    surface.clearFailure()
    surface.forgetRender()
    this.scheduleUpdate()
  }

  // Marks the rendered pages whose pixels are gone, so they render again.
  recheckPixels(reason: string): void {
    this.surfaces.forEach((surface, index) => {
      if (!surface.pixelsLost()) return
      clientLog.add("pixels-lost", `page ${index + 1}, ${reason}`)
      surface.forgetRender()
    })
    this.scheduleUpdate()
  }

  // The scale of a page canvas on this screen.
  private scaleOf(surface: PageSurface): number {
    const shown = entryShownSize(surface.entry)
    const capped = canvasScale(shown, this.layoutValue.scale, window.devicePixelRatio || 1)
    if (capped >= this.layoutValue.scale * (window.devicePixelRatio || 1)) return capped
    // WHY reserve eight viewport layers: three live, four detail and one pending.
    // Five page layers cover PDF, pen, highlight, pictures and a pending PDF.
    const visible = Math.max(1, pagesInView(this.layoutValue, this.scroller.scrollTop, this.scroller.scrollTop + this.scroller.clientHeight).length)
    const viewportPixels = (this.scroller.clientWidth + 96) * (this.scroller.clientHeight + 96) * (window.devicePixelRatio || 1) ** 2
    const available = canvasBudget.limit - viewportPixels * 8
    const cap = Math.max(1_000_000, available / (visible * 5))
    return Math.min(capped, Math.sqrt(cap / (shown.width * shown.height)))
  }

  private scheduleDetail(): void {
    clearTimeout(this.detailTimer)
    for (const surface of this.surfaces) surface.detail.cancel()
    if (this.zooming || this.run) return
    this.detailTimer = window.setTimeout(() => this.updateDetail(), 200)
  }

  private updateDetail(): void {
    if (this.zooming || this.run) return
    const layout = this.layoutValue
    const x = this.scroller.scrollLeft
    const y = this.scroller.scrollTop
    const index = pageAt(layout, x + this.scroller.clientWidth / 2, y + this.scroller.clientHeight / 2)
    const page = layout.pages[index]
    const surface = this.surfaces[index]
    const wanted = layout.scale * (window.devicePixelRatio || 1)
    for (const other of this.surfaces) if (other !== surface) other.detail.free()
    if (!surface || !page || this.scaleOf(surface) >= wanted - 0.001) {
      surface?.detail.free()
      return
    }
    const rect = detailRect(entryShownSize(surface.entry), { x: (x - page.x) / layout.scale, y: (y - page.y) / layout.scale, width: this.scroller.clientWidth / layout.scale, height: this.scroller.clientHeight / layout.scale }, layout.scale, window.devicePixelRatio || 1)
    if (!rect) return surface.detail.free()
    void surface.renderDetail(this.options.pool, rect).catch((error: unknown) => clientLog.add("detail-failed", String(error)))
  }

  // The pages that may keep canvases: the visible pages, and the pages before
  // and after them while the canvas budget allows (canvas-budget.ts).
  private wantedPages(): Set<number> {
    const top = this.scroller.scrollTop
    const bottom = top + this.scroller.clientHeight
    const inView = new Set(pagesInView(this.layoutValue, top, bottom))
    const candidates: PageCandidate[] = pagesToRender(this.layoutValue, top, bottom).map((index) => {
      const surface = this.surfaces[index] as PageSurface
      const ppu = this.scaleOf(surface)
      const size = canvasPixels(surface.entry, ppu)
      return { index, visible: inView.has(index), cost: 2 * size.width * size.height }
    })
    return chooseWithinBudget(candidates, canvasBudget.totalOutside("page:"), canvasBudget.limit)
  }

  private update(): void {
    const wanted = this.wantedPages()
    this.surfaces.forEach((surface, index) => {
      if (!wanted.has(index)) {
        if (surface.free()) {
          const found = this.options.pool.find(surface.entry.source)
          found?.pdf.releasePage(found.index)
        }
      }
    })
    if (this.zooming || this.priorityBusy) return
    const ordered = this.renderPriority === null ? [...wanted] : nearestPages([...wanted], this.renderPriority)
    for (const index of ordered) {
      const surface = this.surfaces[index]
      if (!surface) continue
      const pixelsPerUnit = this.scaleOf(surface)
      if (!needsRender({ zooming: this.zooming, waiting: surface.waiting, failed: surface.failed, wanted: pixelsPerUnit, shown: surface.pixelsPerUnit, rendering: surface.renderingPpu })) continue
      const sharp = this.sharpRun
      const serial = this.renderPriority !== null
      if (serial) this.priorityBusy = true
      void surface.render(this.options.pool, pixelsPerUnit).then((result) => {
        if (result === "done" && sharp && this.sharpRun === sharp) this.finishSharp(performance.now() - sharp.lift)
      }).catch((error: unknown) => {
        const text = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
        // WHY a log line for each failure: the hub log tells what happened on an iPad.
        clientLog.add("render-failed", `page ${index + 1}, ${text}`)
        surface.fail()
        this.recheckPixels("after a failed render")
        if (this.renderErrorShown) return
        this.renderErrorShown = true
        this.options.events.error(`Page ${index + 1} did not render: ${text}`)
      }).finally(() => {
        if (serial) {
          this.priorityBusy = false
          this.scheduleUpdate()
        }
      })
      if (serial) return
    }
    this.renderPriority = null
  }
}
