import { makeBuildBadge } from "../app/build-badge"
import { icon } from "../app/icons"
import type { PinStore } from "../app/pins"
import { saveToolPrefs, type ToolPrefs, type ViewState } from "../app/prefs"
import { SIZE_RANGES } from "../app/sizes"
import { figureScale } from "../figures/figure-scale"
import type { ToolbarButtonId } from "../app/toolbar-buttons"
import type { EraserSweep } from "../ink/eraser"
import { HOLD_MS, HOLD_SLOP_PX, HoldDetector, realClock } from "../ink/hold-detector"
import { GROW_AFTER_MS, HoldGrow } from "../ink/hold-grow"
import type { InkDoc } from "../ink/ink-doc"
import { LiveStroke } from "../ink/live-stroke"
import type { FlatPoints } from "../ink/point-codec"
import { eraseByScribble } from "../ink/scribble-erase"
import { logHoldMoved, shapeOrLogMiss } from "../ink/shape-log"
import { ShapeResize } from "../ink/shape-resize"
import { makeStroke, randomId, type ShapeKind } from "../ink/stroke-model"
import type { OutlineItem } from "../pages/outline-map"
import type { PageList } from "../pages/page-list"
import type { TemplateKind } from "../pages/page-model"
import { rotationMatrix } from "../pages/rotation"
import type { RemoteLiveStroke } from "../sync/live-message"
import { canvasBudget } from "./canvas-budget"
import { paintLine, paintLive } from "./ink-paint"
import { keepLiftPoint } from "../ink/stroke-line"
import type { JoinCandidate } from "./join-picker"
import { ExportSection, type ExportSectionHost } from "./export-section"
import { ItemTools } from "./item-tools"
import { Lasso, type LassoRequest } from "./lasso"
import type { Covered } from "./lasso-overlay"
import { PageActions } from "./page-actions"
import { PageColumn } from "./page-column"
import type { PdfPool } from "./pdf-pool"
import { SearchController } from "./search-controller"
import { SidePanel } from "./side-panel"
import { takeScreenshot } from "./take-screenshot"
import { ToolPanel } from "./tool-panel"
import { Toolbar } from "./toolbar"
import { ViewInput, type ViewInputHost } from "./view-input"
import { PictureInsert } from "./picture-insert"
import { PanelResize } from "./panel-resize"
import type { ToolbarOrder } from "../app/toolbar-order"
import type { FloatingPrefs } from "../app/floating-prefs"
import { copyBarParts } from "./bar-copy"
import { FloatingToolbar } from "./floating-toolbar"

// Below this width the panels lie over the page (Q-A 10.3 line 1).
const NARROW_QUERY = "(max-width: 899px)"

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
  // Lock and the hidden or folded toolbar, the same for every PDF on this device.
  viewState: ViewState
  // The buttons that Settings, Toolbar hides, the same for every PDF.
  hiddenButtons: ReadonlySet<ToolbarButtonId>
  toolbarOrder: ToolbarOrder
  // The Settings switch "Scribble to erase". Read at each pen up, so a change
  // of the switch works at once.
  scribbleErase(): boolean
  // The pinned colors of the library.
  pins: PinStore
  // The sync status (a compact dot) and the cog, shown in the toolbar.
  statusElement: HTMLElement
  settingsButton: HTMLButtonElement
  // The table of contents of the own PDF, with PDF page numbers.
  outline(): Promise<OutlineItem[]>
  // The other PDFs of the library that can join as pages.
  candidates(): JoinCandidate[]
  // Writes the SHA-256 of a joined PDF into the file entry (library.addSources).
  keepSource(sha256: string): void
  savePicture(bytes: Uint8Array): Promise<string>
  // The kind of page that the "+" at the end of the Pages tab adds.
  endPageKind: TemplateKind
  // True for a figure (unit 4.14): the page tools are off, the one page keeps its size.
  fixedPages: boolean
  // The Export section of the tool panel.
  exporter: ExportSectionHost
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
  private readonly lasso: Lasso
  // The text box, select text and comment tools (unit 3.1).
  private readonly tools: ItemTools
  private readonly pictures: PictureInsert
  private pictureBusy = false
  private readonly liveCanvas: HTMLCanvasElement
  private readonly localCanvas: HTMLCanvasElement
  private localPainted = 0
  // The live highlights. WHY a second canvas: the page multiplies it onto the
  // PDF, like the highlight canvas of a page (ink-layers.ts).
  private readonly liveHighlight: HTMLCanvasElement
  private readonly toolbar: Toolbar
  private readonly floating: FloatingToolbar
  private readonly live = new LiveStroke()
  // Hold to shape: the pen held still at the end of a stroke (unit 2.2).
  // WHY the break callback: a pen that moves after a pause breaks the hold, and the stroke
  // does not snap. The log line tells that apart from a stroke that is no shape (Q-A 2:14.4).
  private readonly hold = new HoldDetector(() => this.shapeLiveStroke(), realClock, HOLD_MS, HOLD_SLOP_PX, (paused, moved) => this.holdBroke(paused, moved))
  // Resize after hold to shape: set at the snap, until the lift (unit 4.12).
  private resize: ShapeResize | null = null
  // Hold to grow (unit 3.1): the free highlighter grows while the pen rests.
  private readonly grow = new HoldGrow()
  private growTimer = 0
  private growFrame = 0
  private readonly input: ViewInput
  private readonly cleanups: (() => void)[] = []
  private liveFrame = 0
  private eraserLast: { key: string; x: number; y: number } | null = null
  private remoteLive: { strokes(): RemoteLiveStroke[] } | null = null
  private viewState: ViewState
  private readonly showBarButton: HTMLButtonElement
  private readonly narrow = window.matchMedia(NARROW_QUERY)
  private readonly actions: PageActions
  private readonly sidePanel: SidePanel
  private readonly toolPanel: ToolPanel
  private readonly search: SearchController
  private readonly exportSection: ExportSection
  private readonly panelEdges: PanelResize[]

  constructor(private readonly options: PdfViewOptions) {
    const view = document.createElement("section")
    view.className = "pdf-view"
    view.dataset["fileId"] = options.fileId
    this.viewState = this.fitPanels({ ...options.viewState })
    this.actions = new PageActions({
      pageList: options.pageList,
      pool: options.pool,
      locked: () => this.viewState.locked,
      goTo: (id) => this.column.goTo(id),
      changed: () => options.onInkChange(),
      message: (text) => options.onError(text),
      candidates: () => options.candidates(),
      keepSource: (sha256) => options.keepSource(sha256),
      endKind: options.endPageKind,
      fixed: options.fixedPages,
    })
    this.sidePanel = new SidePanel({
      pageList: options.pageList,
      ink: options.ink,
      pool: options.pool,
      actions: this.actions,
      loadOutline: () => options.outline(),
      pick: (id) => this.pick(id),
      locked: () => this.viewState.locked,
    })
    this.toolPanel = new ToolPanel()
    this.toolbar = new Toolbar(
      {
        prefs: options.tools,
        locked: this.viewState.locked,
        folded: this.viewState.toolbarFolded,
        hidden: options.hiddenButtons,
        order: options.toolbarOrder,
        pins: options.pins,
        status: options.statusElement,
        settings: options.settingsButton,
        // WHY: the iPad user must see which build runs (Q-A 2:12.1, Q-A 2:14.3). Only the top bar has it.
        badge: makeBuildBadge(),
        exportName: options.exporter.figure === true ? "Export PNG" : "Export PDF",
      },
      {
        picture: () => this.pictures.pick(),
        back: () => options.onBack(),
        export: () => {
          if (!this.viewState.toolPanel) this.togglePanel("toolPanel")
          void this.exportSection.start()
        },
        change: (prefs) => {
          saveToolPrefs(prefs)
          this.toolbar.setCurrent(prefs)
          this.floating.setCurrent(prefs)
          // WHY: another tool leaves the selection behind (Q-A 14.4 line 1).
          if (prefs.tool !== "lasso") this.lasso.clear()
          this.tools.prefsChanged(prefs)
          this.element.dataset["activeTool"] = prefs.tool
        },
        undo: () => this.undo(),
        redo: () => this.redo(),
        fitWidth: () => this.column.fitWidth(),
        lock: (locked) => this.setViewState({ ...this.viewState, locked }),
        fold: (folded) => this.setViewState({ ...this.viewState, toolbarFolded: folded }),
        hide: () => this.setViewState({ ...this.viewState, toolbarHidden: true }),
        sidePanel: () => this.togglePanel("sidePanel"),
        toolPanel: () => this.togglePanel("toolPanel"),
        bookmark: () => this.bookmarkCurrent(),
        goToNumber: (number) => this.goToNumber(number),
      },
    )
    const barCopy = copyBarParts(options.statusElement, options.settingsButton)
    this.cleanups.push(barCopy.stop)
    this.floating = new FloatingToolbar({ prefs: options.tools, locked: this.viewState.locked, folded: false, hidden: new Set(), order: options.toolbarOrder, pins: options.pins, status: barCopy.status, settings: barCopy.settings, exportName: options.exporter.figure === true ? "Export PNG" : "Export PDF" }, this.toolbar.actions)
    this.column = new PageColumn({
      fileId: options.fileId,
      ink: options.ink,
      pageList: options.pageList,
      pool: options.pool,
      events: {
        zoomed: (zoom, _scale, canReturn) => {
          this.element.dataset["zoom"] = zoom.toFixed(3)
          this.toolbar.setZoom(zoom, canReturn)
          this.floating.toolbar.setZoom(zoom, canReturn)
          this.lasso.reposition()
          this.tools.reposition()
        },
        moved: () => {
          if (this.live.active) {
            this.clearLocal()
            this.scheduleLivePaint()
          }
          // WHY: the live canvas does not scroll. A remote live stroke must move.
          if (this.remoteLive && this.remoteLive.strokes().length > 0) this.scheduleLivePaint()
          this.lasso.reposition()
          this.tools.reposition()
        },
        resized: () => {
          this.sizeLiveCanvas()
          this.scheduleLivePaint()
          this.lasso.reposition()
          this.tools.reposition()
        },
        // WHY: during a pinch the pages are one scaled picture. The overlays
        // (selection, text box, comment icons, live canvases) would stay at
        // the old place, so the style sheet hides them until the pinch ends.
        pinch: (active) => this.element.classList.toggle("pinching", active),
        position: () => this.showPosition(),
        inkChanged: (surface) => {
          this.lasso.inkChanged(surface.entry.inkKey)
          this.tools?.refreshNotes()
          this.tools?.select.reposition()
          this.search?.inkChanged(surface.entry.id)
        },
        pagesChanged: () => {
          this.lasso.pagesChanged()
          this.sidePanel.pagesChanged()
          this.search.pagesChanged()
          this.showPosition()
          this.scheduleLivePaint()
        },
        error: (message) => options.onError(message),
      },
    })
    this.lasso = new Lasso({
      pictures: options.pool.pictures,
      ink: options.ink,
      column: this.column,
      pins: options.pins,
      repaint: () => this.scheduleLivePaint(),
      changed: () => options.onInkChange(),
      screenshot: (request) => void this.screenshot(request),
      covered: () => this.coveredByPanels(),
    })
    this.pictures = new PictureInsert({ column: this.column, ink: options.ink, device: options.device, locked: () => this.viewState.locked, save: (bytes) => options.savePicture(bytes), changed: () => options.onInkChange(), message: (text) => options.onError(text) })
    this.search = new SearchController({
      pool: options.pool,
      column: this.column,
      ink: options.ink,
      panel: this.toolPanel,
      close: () => this.setViewState({ ...this.viewState, toolPanel: false }),
      noteHits: (ids, currentId) => this.tools?.setNoteHits(ids, currentId),
      showNote: (key, id) => this.tools?.showNote(key, id),
    })
    this.exportSection = new ExportSection(options.exporter)
    this.toolPanel.addSection("export", "Export", this.exportSection.element)
    this.scroller = this.column.scroller
    const stage = document.createElement("div")
    stage.className = "stage"
    this.liveCanvas = document.createElement("canvas")
    this.liveCanvas.className = "live-ink"
    this.localCanvas = document.createElement("canvas")
    this.localCanvas.className = "live-ink local-ink"
    this.liveHighlight = document.createElement("canvas")
    this.liveHighlight.className = "live-hl"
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
    stage.append(this.scroller, this.liveHighlight, this.liveCanvas, this.localCanvas, this.lasso.overlay.element, this.showBarButton)
    this.tools = new ItemTools({
      ink: options.ink,
      column: this.column,
      stage,
      scroller: this.scroller,
      pool: options.pool,
      colors: () => options.pins.pins("highlighter"),
      message: (text) => options.onError(text),
      prefs: () => this.toolbar.current,
      locked: () => this.viewState.locked,
      figure: options.fixedPages,
      changed: () => options.onInkChange(),
      undo: () => this.undo(),
      redo: () => this.redo(),
    })
    // The panels sit beside the stage. On a narrow screen they lie over it.
    const body = document.createElement("div")
    body.className = "view-body"
    body.append(this.sidePanel.element, stage, this.toolPanel.element)
    this.panelEdges = (["left", "right"] as const).map((side) => new PanelResize({
      body,
      side,
      panel: side === "left" ? this.sidePanel.element : this.toolPanel.element,
      begin: () => { this.drawCancel(); this.column.zoomEnd(); this.column.holdResize(true) },
      end: () => { this.column.holdResize(false); this.lasso.reposition(); this.tools.reposition() },
    }))
    view.append(this.toolbar.element, body, this.pictures.input, this.floating.element)
    this.element = view
    // WHY: the style sheet reads the tool (the icons of comments ignore taps
    // while the lasso is on).
    view.dataset["activeTool"] = options.tools.tool
    this.paintViewState()
    const onNarrow = (): void => this.setViewState(this.fitPanels(this.viewState))
    this.narrow.addEventListener("change", onNarrow)
    this.cleanups.push(() => this.narrow.removeEventListener("change", onNarrow))
    // Cmd+F opens the tool panel and puts the cursor in the search field.
    // Esc closes the panel, unless a menu or a dialog uses the key.
    const onKey = (event: KeyboardEvent): void => {
      const busy = document.querySelector(".menu, .color-picker, dialog[open]")
      if (event.key === "Escape" && this.lasso.hasSelection && !busy) {
        this.lasso.clear()
      } else if (event.metaKey && !event.ctrlKey && !event.altKey && event.key.toLowerCase() === "f") {
        event.preventDefault()
        if (this.viewState.toolPanel) this.search.focus()
        else this.togglePanel("toolPanel")
      } else if (event.key === "Escape" && this.viewState.toolPanel && !busy) {
        this.setViewState({ ...this.viewState, toolPanel: false })
      }
    }
    window.addEventListener("keydown", onKey)
    this.cleanups.push(() => window.removeEventListener("keydown", onKey))

    const um = options.ink.undoManager
    const history = (): void => { this.toolbar.setHistory(um.canUndo(), um.canRedo()); this.floating.toolbar.setHistory(um.canUndo(), um.canRedo()) }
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
    this.showPosition()
  }

  // Settings, Toolbar changed the list of hidden buttons.
  setHiddenButtons(hidden: ReadonlySet<ToolbarButtonId>): void {
    this.toolbar.setHiddenButtons(hidden)
  }

  setToolbarOrder(order: ToolbarOrder): void { this.toolbar.setOrder(order) }
  setFloating(prefs: FloatingPrefs): void { this.floating.set(prefs) }

  destroy(): void {
    this.toolbar.destroy()
    this.floating.destroy()
    for (const edge of this.panelEdges) edge.destroy()
    this.column.destroy()
    this.sidePanel.destroy()
    this.search.destroy()
    this.exportSection.destroy()
    this.lasso.destroy()
    this.tools.destroy()
    this.pictures.destroy()
    this.input.destroy()
    for (const cleanup of this.cleanups) cleanup()
    cancelAnimationFrame(this.liveFrame)
    this.liveCanvas.width = 0
    this.liveCanvas.height = 0
    this.liveHighlight.width = 0
    this.liveHighlight.height = 0
    this.localCanvas.width = 0
    this.localCanvas.height = 0
    canvasBudget.set("live", 0)
  }

  // The bytes of a PDF arrived: pages that waited for them render now.
  bytesArrived(): void {
    this.options.pool.pictures.arrived()
    this.column.retryMissing()
    this.sidePanel.bytesArrived()
    this.search.bytesArrived()
  }

  // ---- Place and panels ---------------------------------------------------------

  // The number and the bookmark of the page at the reading line.
  private showPosition(): void {
    const entries = this.column.entries()
    const index = this.column.currentIndex()
    const entry = entries[index]
    if (!entry) return
    this.toolbar.setPosition(index + 1, entries.length)
    this.toolbar.setBookmarked(entry.bookmarked)
    this.floating.toolbar.setPosition(index + 1, entries.length)
    this.floating.toolbar.setBookmarked(entry.bookmarked)
    this.sidePanel.setCurrent(entry.id)
    this.element.dataset["page"] = String(index + 1)
  }

  private bookmarkCurrent(): void {
    const entry = this.column.entries()[this.column.currentIndex()]
    if (entry) this.actions.toggleBookmark(entry.id)
  }

  private goToNumber(number: number): void {
    const entries = this.column.entries()
    const entry = entries[Math.max(1, Math.min(entries.length, number)) - 1]
    if (entry) this.column.goTo(entry.id)
  }

  // The file list opened this PDF at a line of the content search (unit 4.13, Q-A 2:18.2
  // line 3). `number` is the place of the page in the view, from 1. Opens the tool panel with
  // the word, marks it on the page and shows that page.
  showSearch(query: string, number: number): void {
    if (!this.viewState.toolPanel) this.setViewState(this.fitPanels({ ...this.viewState, toolPanel: true, ...(this.narrow.matches ? { sidePanel: false } : {}) }))
    const entries = this.column.entries()
    const entry = entries[Math.max(1, Math.min(entries.length, number)) - 1]
    this.search.show(query, entry?.id ?? null)
    if (entry) this.column.goTo(entry.id)
  }

  // WHY one panel at a time on a narrow screen: both would lie over the page.
  private fitPanels(state: ViewState): ViewState {
    return this.narrow.matches && state.sidePanel && state.toolPanel ? { ...state, toolPanel: false } : state
  }

  // WHY: panel edges also cover the stage. Menus must stay beyond their touch areas.
  private coveredByPanels(): Covered {
    const stage = this.scroller.getBoundingClientRect()
    const side = this.viewState.sidePanel ? this.panelEdges[0]?.edge.getBoundingClientRect() : null
    const tools = this.viewState.toolPanel ? this.panelEdges[1]?.edge.getBoundingClientRect() : null
    return { left: side ? Math.max(0, side.right - stage.left) : 0, right: tools ? Math.max(0, stage.right - tools.left) : 0 }
  }

  private togglePanel(which: "sidePanel" | "toolPanel"): void {
    const open = !this.viewState[which]
    const other = which === "sidePanel" ? "toolPanel" : "sidePanel"
    this.setViewState(this.fitPanels({ ...this.viewState, [which]: open, ...(open && this.narrow.matches ? { [other]: false } : {}) }))
    if (open && which === "toolPanel") this.search.focus()
  }

  // A tap on a page picture or a contents entry. A panel over the page closes.
  private pick(id: string): void {
    this.lasso.clear()
    this.column.goTo(id)
    if (this.narrow.matches && this.viewState.sidePanel) this.setViewState({ ...this.viewState, sidePanel: false })
  }

  // ---- Lock and the hidden toolbar ------------------------------------------

  locked(): boolean {
    return this.viewState.locked
  }

  private setViewState(state: ViewState): void {
    this.viewState = state
    if (state.locked) {
      this.drawCancel()
      this.lasso.clear()
      this.tools.lockOn()
    }
    this.paintViewState()
    this.options.onViewState(state)
  }

  private paintViewState(): void {
    const state = this.viewState
    this.element.dataset["locked"] = String(state.locked)
    this.element.dataset["sidePanel"] = String(state.sidePanel)
    this.element.dataset["toolPanel"] = String(state.toolPanel)
    this.element.classList.toggle("bar-hidden", state.toolbarHidden)
    this.toolbar.element.hidden = state.toolbarHidden
    if (state.toolbarHidden) this.toolbar.closePicker()
    this.toolbar.setFolded(state.toolbarFolded)
    this.toolbar.setLocked(state.locked)
    this.floating.setLocked(state.locked)
    this.showBarButton.hidden = !state.toolbarHidden
    this.sidePanel.setOpen(state.sidePanel)
    this.sidePanel.setLocked()
    this.toolPanel.setOpen(state.toolPanel)
    this.panelEdges[0]?.setOpen(state.sidePanel)
    this.panelEdges[1]?.setOpen(state.toolPanel)
    this.search.setOpen(state.toolPanel)
    this.toolbar.setPanels(state.sidePanel, state.toolPanel)
    this.floating.toolbar.setPanels(state.sidePanel, state.toolPanel)
    // WHY: a panel over the page moves the part of the stage where the menu shows.
    this.lasso.reposition()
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
    // WHY: a stylus that touches down during a pinch needs the real layout.
    if (this.column.pinching) this.column.zoomEnd()
    if (this.tools.consume(event)) return false
    if (this.viewState.locked) return false
    const prefs = this.toolbar.current
    // WHY before the page test: a corner handle can lie outside the page.
    if (prefs.tool === "lasso") return this.lasso.start(event)
    if (prefs.tool === "text" || prefs.tool === "select-text" || prefs.tool === "comment") return this.tools.start(event)
    const point = this.column.pagePoint(event.clientX, event.clientY)
    if (!point?.inside) return false
    this.options.ink.endStep()
    if (prefs.tool === "eraser") {
      this.eraserLast = { key: point.key, x: point.x, y: point.y }
      this.erase(point.key, point.x, point.y, point.x, point.y)
      return true
    }
    const pick = prefs[prefs.tool]
    // WHY: on a figure the sizes follow the picture width (unit 4.14, Q-A 3:5.3). A PDF gets 1.
    const k = this.options.fixedPages ? figureScale(this.column.surfaceAt(point.index)?.entry.width) : 1
    const width = pick.width * k
    this.clearLocal()
    this.live.start({ id: randomId(), page: point.key, tool: prefs.tool, color: pick.color, width })
    this.live.add([point.x, point.y])
    this.resize = null
    this.hold.start(event.clientX, event.clientY)
    if (prefs.tool === "highlighter") this.startGrow(event, width, SIZE_RANGES.highlighter.max * k)
    this.scheduleLivePaint()
    return true
  }

  // ---- Hold to grow ---------------------------------------------------------

  private startGrow(event: PointerEvent, width: number, max: number): void {
    this.stopGrow()
    this.grow.start(event.clientX, event.clientY, performance.now(), width, max)
    this.growTimer = window.setTimeout(() => {
      this.growTimer = 0
      this.growStep()
    }, GROW_AFTER_MS)
  }

  // One frame of the growth. The stroke is a dot under the tip, so the dot
  // shows the size.
  private growStep(): void {
    this.growFrame = 0
    const now = performance.now()
    if (this.grow.phase(now) !== "growing") return
    this.live.setWidth(this.grow.widthAt(now))
    this.scheduleLivePaint()
    if (!this.grow.atMax(now)) this.growFrame = requestAnimationFrame(() => this.growStep())
  }

  private moveGrow(event: PointerEvent): void {
    const now = performance.now()
    if (this.grow.phase(now) === "ended") return
    this.grow.move(event.clientX, event.clientY, now)
    if (this.grow.phase(now) !== "ended") return
    // The pen moved: the stroke keeps the width that it has now.
    this.stopGrowTimers()
    this.live.setWidth(this.grow.widthAt(now))
  }

  private stopGrowTimers(): void {
    window.clearTimeout(this.growTimer)
    this.growTimer = 0
    cancelAnimationFrame(this.growFrame)
    this.growFrame = 0
  }

  private stopGrow(): void {
    this.stopGrowTimers()
    this.grow.stop()
  }

  // A finger tap (view-input.ts). The text box and comment tools use it.
  fingerTap(event: PointerEvent): void {
    this.tools.fingerTap(event)
  }

  drawMove(events: PointerEvent[]): void {
    if (this.lasso.active) return this.lasso.move(events)
    if (this.tools.active) {
      const last = events[events.length - 1]
      if (last) this.tools.move(last)
      return
    }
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
    // After the snap, the pen resizes the shape until the lift (unit 4.12). It adds no points.
    if (this.live.shape) return this.resizeShape(info.page, events[events.length - 1])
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
    const lastEvent = events[events.length - 1]
    if (lastEvent) {
      this.hold.move(lastEvent.clientX, lastEvent.clientY)
      this.moveGrow(lastEvent)
    }
    this.scheduleLivePaint()
  }

  // The pen held still for 0.5 s: a line, a box or a circle replaces the stroke
  // if the stroke is one. Else nothing changes (Q-A 14.4 lines 5 and 6).
  private shapeLiveStroke(): void {
    const info = this.live.info
    if (!info || this.live.shape) return
    const found = shapeOrLogMiss(this.live.points, this.column.layout.scale, info.tool)
    if (!found) return
    // WHY the last point: it is where the pen is now. The resize measures from there.
    const n = this.live.points.length
    const anchor = { x: this.live.points[n - 2] as number, y: this.live.points[n - 1] as number }
    this.live.replace(found.points, found.kind)
    this.resize = found.frame ? new ShapeResize(found.frame, anchor) : null
    this.clearLocal()
    this.scheduleLivePaint()
  }

  private holdBroke(pausedMs: number, movedPx: number): void {
    const info = this.live.info
    if (info && !this.live.shape) logHoldMoved(this.live.points, this.column.layout.scale, info.tool, pausedMs, movedPx)
  }

  // The pen moved after the snap: the shape follows it (unit 4.12, Q-A 2:12.4). The page of
  // the stroke is fixed, so a pen over another page still resizes the shape on its own page.
  private resizeShape(page: string, event: PointerEvent | undefined): void {
    const index = this.column.indexOfKey(page)
    const point = event && this.resize && index >= 0 ? this.column.pagePoint(event.clientX, event.clientY, index) : null
    if (!point || !this.resize) return
    const points = this.resize.move(point.x, point.y, this.column.layout.scale)
    if (!points) return
    this.live.reshape(points)
    this.scheduleLivePaint()
  }

  drawEnd(event: PointerEvent | null): void {
    this.hold.stop()
    this.stopGrow()
    if (this.lasso.active) return this.lasso.end(event)
    if (this.tools.active) return this.tools.end(event)
    if (this.eraserLast) {
      this.eraserLast = null
      this.options.ink.endStep()
      return
    }
    // The saved shape has the dense points of every shape. WHY: the live shape has the
    // corners only, to keep the live message small (ink/shape-resize.ts).
    const resized = this.resize?.finalPoints()
    if (resized) this.live.reshape(resized)
    this.resize = null
    const info = this.live.info
    if (info && event && !this.live.shape) {
      const index = this.column.indexOfKey(info.page)
      const point = index < 0 ? null : this.column.pagePoint(event.clientX, event.clientY, index)
      if (point && keepLiftPoint(this.live.points, point.x, point.y, this.column.layout.scale)) this.live.add([point.x, point.y])
    }
    const result = this.live.end()
    this.scheduleLivePaint()
    if (!result || result.points.length === 0) return
    const { info: start, points, shape } = result
    // Scribble to erase (Q-A 24.3). WHY the pen only: the highlighter makes wide
    // marks that often go back and forth. WHY not after a shape: a stroke that a
    // hold turned into a shape is final, and a shape never erases. A scribble
    // that ends in a hold stays a scribble, because detectShape refuses it.
    // The live message already ended, so the other screens drop the live
    // zigzag now and see the erase from the document.
    if (start.tool === "pen" && !shape && this.options.scribbleErase() && eraseByScribble(this.options.ink, start.page, points, this.column.layout.scale, start.width)) {
      // WHY synchronous: the ink that went is repainted by the document
      // observer before the scribble pixels leave. No blank frame, no flash.
      this.clearLocal()
      this.options.onInkChange()
      return
    }
    this.options.ink.addStroke(start.page, makeStroke({ id: start.id, tool: start.tool, color: start.color, width: start.width, points, device: this.options.device, time: Date.now(), ...(shape ? { shape } : {}) }))
    // WHY synchronous: saved page ink paints before the live pixels leave.
    this.clearLocal()
    this.options.ink.endStep()
    this.options.onInkChange()
  }

  drawCancel(): void {
    this.hold.stop()
    this.resize = null
    this.stopGrow()
    this.lasso.cancel()
    this.tools.cancel()
    this.eraserLast = null
    this.live.cancel()
    this.clearLocal()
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
    this.localCanvas.width = this.liveCanvas.width
    this.localCanvas.height = this.liveCanvas.height
    this.localPainted = 0
    // WHY zero: the highlight canvas gets its size when a highlight needs it.
    this.liveHighlight.width = 0
    this.liveHighlight.height = 0
    this.countLive()
  }

  private countLive(): void {
    canvasBudget.set("live", this.liveCanvas.width * this.liveCanvas.height + this.localCanvas.width * this.localCanvas.height + this.liveHighlight.width * this.liveHighlight.height)
  }

  private scheduleLivePaint(): void {
    if (this.liveFrame) return
    this.liveFrame = requestAnimationFrame(() => {
      this.liveFrame = 0
      this.paintLiveStroke()
    })
  }

  private clearLocal(): void {
    const ctx = this.localCanvas.getContext("2d")
    ctx?.setTransform(1, 0, 0, 1, 0, 0)
    ctx?.clearRect(0, 0, this.localCanvas.width, this.localCanvas.height)
    this.localPainted = 0
  }

  private paintLiveStroke(): void {
    this.tools.refreshNoteVisibility()
    const ctx = this.liveCanvas.getContext("2d")
    if (!ctx) return
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, this.liveCanvas.width, this.liveCanvas.height)
    const dpr = window.devicePixelRatio || 1
    const layout = this.column.layout
    const s = layout.scale * dpr
    // The context of the highlight canvas. It gets its size and is cleared when
    // the first highlight of the frame asks for it.
    let highlightCtx: CanvasRenderingContext2D | null = null
    const highlight = (): CanvasRenderingContext2D | null => {
      if (highlightCtx) return highlightCtx
      if (this.liveHighlight.width !== this.liveCanvas.width) this.liveHighlight.width = this.liveCanvas.width
      if (this.liveHighlight.height !== this.liveCanvas.height) this.liveHighlight.height = this.liveCanvas.height
      this.countLive()
      highlightCtx = this.liveHighlight.getContext("2d")
      highlightCtx?.setTransform(1, 0, 0, 1, 0, 0)
      highlightCtx?.clearRect(0, 0, this.liveHighlight.width, this.liveHighlight.height)
      return highlightCtx
    }
    // Sets the transform of a page (page units), then calls `draw`. A highlight
    // goes to the highlight canvas and stays inside the page.
    const onPage = (key: string, draw: (ctx: CanvasRenderingContext2D) => void, layer: "pen" | "highlight" = "pen"): void => {
      const index = this.column.indexOfKey(key)
      const rect = layout.pages[index]
      const entry = this.column.surfaceAt(index)?.entry
      if (!rect || !entry) return
      const target = layer === "highlight" ? highlight() : ctx
      if (!target) return
      // The points are in the unrotated page. The matrix turns them to the page as shown.
      const [a, b, c, d, e, f] = rotationMatrix(entry.rotation, { width: entry.width, height: entry.height })
      target.save()
      target.setTransform(s * a, s * b, s * c, s * d, s * e + (rect.x - this.scroller.scrollLeft) * dpr, s * f + (rect.y - this.scroller.scrollTop) * dpr)
      if (layer === "highlight") {
        target.beginPath()
        target.rect(0, 0, entry.width, entry.height)
        target.clip()
      }
      draw(target)
      target.restore()
    }
    const paint = (key: string, points: FlatPoints, width: number, color: string, isHighlighter: boolean, shape?: ShapeKind): void => {
      if (points.length === 0) return
      onPage(key, (target) => paintLive(target, points, width, color, isHighlighter, shape), isHighlighter ? "highlight" : "pen")
    }
    const remote = this.remoteLive?.strokes() ?? []
    // WHY the data field: the browser check reads it to find a remote stroke.
    this.liveCanvas.dataset["remote"] = String(remote.length)
    for (const stroke of remote) paint(stroke.page, stroke.points, stroke.width, stroke.color, stroke.tool === "highlighter", stroke.shape)
    const info = this.live.info
    if (info?.tool === "pen" && !this.live.shape) {
      const target = this.localCanvas.getContext("2d")
      const index = this.column.indexOfKey(info.page)
      const rect = layout.pages[index]
      const entry = this.column.surfaceAt(index)?.entry
      if (target && rect && entry && this.live.points.length > this.localPainted) {
        const [a, b, c, d, e, f] = rotationMatrix(entry.rotation, entry)
        target.setTransform(s * a, s * b, s * c, s * d, s * e + (rect.x - this.scroller.scrollLeft) * dpr, s * f + (rect.y - this.scroller.scrollTop) * dpr)
        paintLine(target, this.live.points, info.width, info.color, false, undefined, this.localPainted)
        this.localPainted = this.live.points.length
      }
    } else if (info) paint(info.page, this.live.points, info.width, info.color, info.tool === "highlighter", this.live.shape ?? undefined)
    this.lasso.paint(onPage)
    // WHY: with no live highlight the canvas gives its memory back.
    if (!highlightCtx && (this.liveHighlight.width !== 0 || this.liveHighlight.height !== 0)) {
      this.liveHighlight.width = 0
      this.liveHighlight.height = 0
      this.countLive()
    }
  }

  // ---- Screenshot ----------------------------------------------------------------

  // The Screenshot of the lasso menu. A failure shows a plain message.
  private async screenshot(request: LassoRequest): Promise<void> {
    if (this.pictureBusy) return
    const index = this.column.indexOfKey(request.key)
    const entry = this.column.surfaceAt(index)?.entry
    if (!entry) return
    this.pictureBusy = true
    try {
      const message = await takeScreenshot({
        pool: this.options.pool,
        entry,
        pageNumber: index + 1,
        content: this.options.ink.content(request.key),
        box: request.box,
        ink: request.ink,
        name: this.options.title,
      })
      if (message) this.options.onError(message)
    } catch (error) {
      this.options.onError(`x-pdf could not make the picture. ${error instanceof Error ? error.message : String(error)}`)
    } finally {
      this.pictureBusy = false
    }
  }

  // ---- Undo -------------------------------------------------------------------

  // Lock stops undo and redo too: the buttons hide, and the two-finger taps
  // and Cmd+Z do nothing (Q-A 7.4 line 2).
  // Both return true when they changed something.
  undo(): boolean {
    if (this.live.active || this.eraserLast || this.lasso.active || this.viewState.locked) return false
    const done = !!this.options.ink.undoManager.undo()
    if (done) this.options.onInkChange()
    this.options.ink.endStep()
    return done
  }

  redo(): boolean {
    if (this.live.active || this.eraserLast || this.lasso.active || this.viewState.locked) return false
    const done = !!this.options.ink.undoManager.redo()
    if (done) this.options.onInkChange()
    this.options.ink.endStep()
    return done
  }
}
