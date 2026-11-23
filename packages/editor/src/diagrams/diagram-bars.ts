import type { FloatingPrefs } from "../app/floating-prefs"
import { loadFloatingPrefs, saveToolPrefs, type Tool, type ToolPrefs } from "../app/prefs"
import type { PinStore } from "../app/pins"
import type { ToolbarButtonId } from "../app/toolbar-buttons"
import type { ToolbarOrder } from "../app/toolbar-order"
import { copyBarParts } from "../viewer/bar-copy"
import { FloatingToolbar } from "../viewer/floating-toolbar"
import { Toolbar } from "../viewer/toolbar"
import { barShift, type Rect } from "./avoid-bar"
import type { HandHost, HandSettings, HandTool } from "./hand-tools"

// The x-pdf toolbar of the diagram view (unit 4.9, Q-A 2:3.3 lines 1 and 7,
// Q-A 2:4.3 lines 2 and 3). This file is in the main chunk: it imports no
// Excalidraw and no React.
//
// - The bar is the one of a PDF page, with the PDF-only parts hidden.
// - It follows the toolbar setting of a PDF: the top bar, or the floating
//   toolbar when Settings turns it on. Back and Save stay in the diagram bar.
// - The tool is off when the diagram opens: Excalidraw has its selection tool,
//   as in unit 4.8. A tap on Pen, Highlighter, Eraser or Lasso turns it on.
//   A tool of Excalidraw turns it off again.
// - The colors, the sizes and the pins are the same as on a PDF page. A change
//   goes to the saved tool settings, so both views share one setting.

export interface DiagramBarsOptions {
  tools: ToolPrefs
  hiddenButtons: ReadonlySet<ToolbarButtonId>
  toolbarOrder: ToolbarOrder
  pins: PinStore
  status: { element: HTMLElement; stop(): void }
  settingsButton: HTMLButtonElement
  scribbleErase: () => boolean
  stage: HTMLElement
  back(): void
  undo(): void
  redo(): void
  // The tool state changed: the editor must read it again.
  handChanged(): void
}

const HAND_TOOLS: readonly Tool[] = ["pen", "highlighter", "eraser", "lasso"]

// WHY: the diagram has no text box, no select text and no comment tool. The bar
// then shows the pen as its remembered tool, so the color and the size show.
function remembered(prefs: ToolPrefs): ToolPrefs {
  return HAND_TOOLS.includes(prefs.tool) ? prefs : { ...prefs, tool: "pen" }
}

export class DiagramBars implements HandHost {
  readonly toolbar: Toolbar
  readonly floating: FloatingToolbar
  private prefs: ToolPrefs
  private on = false
  private floatingOn = loadFloatingPrefs().enabled
  private readonly stopCopy: () => void
  private readonly watchers: (() => void)[] = []
  private shift = 0
  private frame = 0

  constructor(private readonly options: DiagramBarsOptions) {
    this.prefs = remembered(options.tools)
    const actions = {
      export: () => undefined,
      picture: () => undefined,
      back: () => options.back(),
      change: (prefs: ToolPrefs) => this.change(prefs),
      pick: (tool: Tool) => {
        if (HAND_TOOLS.includes(tool)) this.setOn(true)
      },
      undo: () => options.undo(),
      redo: () => options.redo(),
      fitWidth: () => undefined,
      lock: () => undefined,
      fold: () => undefined,
      hide: () => undefined,
      sidePanel: () => undefined,
      toolPanel: () => undefined,
      bookmark: () => undefined,
      goToNumber: () => undefined,
    }
    this.toolbar = new Toolbar(
      { prefs: this.prefs, locked: false, folded: false, hidden: options.hiddenButtons, order: options.toolbarOrder, pins: options.pins, status: options.status.element, settings: options.settingsButton, context: "diagram", idle: true },
      actions,
    )
    const copy = copyBarParts(options.status.element, options.settingsButton)
    this.stopCopy = copy.stop
    this.floating = new FloatingToolbar({ prefs: this.prefs, locked: false, folded: false, hidden: new Set(), order: options.toolbarOrder, pins: options.pins, status: copy.status, settings: copy.settings, context: "diagram", idle: true }, actions)
    // WHY: Undo and Redo of Excalidraw have no state that the bar can read, so both stay on.
    this.toolbar.setHistory(true, true)
    this.floating.toolbar.setHistory(true, true)
    this.paintPlace()
    this.watch()
  }

  // ---- The tool ------------------------------------------------------------

  settings(): HandSettings | null {
    if (!this.on) return null
    const prefs = this.prefs
    const tool = prefs.tool as HandTool
    const pick = tool === "highlighter" ? prefs.highlighter : prefs.pen
    return { tool, color: pick.color, width: pick.width, eraserMode: prefs.eraserMode, eraserSize: prefs.eraserSize, scribble: this.options.scribbleErase() }
  }

  excalidrawPicked(): void {
    this.setOn(false)
  }

  shortcut(tool: "pen" | "eraser"): void {
    this.change({ ...this.prefs, tool })
    this.setOn(true)
  }

  lassoPicked(): void {
    this.setOn(false)
  }

  // True when the point lies on the floating toolbar. A folded bar counts too (a dot).
  onBar(x: number, y: number): boolean {
    const el = this.floating.element
    if (!this.floatingOn || el.hidden) return false
    const rect = el.getBoundingClientRect()
    return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom
  }

  private change(prefs: ToolPrefs): void {
    this.prefs = prefs
    saveToolPrefs(prefs)
    this.toolbar.setCurrent(prefs)
    this.floating.setCurrent(prefs)
  }

  private setOn(on: boolean): void {
    this.on = on
    this.toolbar.setIdle(!on)
    this.floating.setIdle(!on)
    this.options.handChanged()
  }

  get active(): boolean {
    return this.on
  }

  // ---- Settings of the toolbar ---------------------------------------------

  setHiddenButtons(hidden: ReadonlySet<ToolbarButtonId>): void {
    this.toolbar.setHiddenButtons(hidden)
  }

  setToolbarOrder(order: ToolbarOrder): void {
    this.toolbar.setOrder(order)
  }

  setFloating(prefs: FloatingPrefs): void {
    this.floating.set(prefs)
    this.floatingOn = prefs.enabled
    this.paintPlace()
    this.layout()
  }

  // The top bar shows when the floating toolbar is off (Q-A 2:4.3 line 3).
  private paintPlace(): void {
    this.toolbar.element.hidden = this.floatingOn
    this.options.stage.dataset["bar"] = this.floatingOn ? "floating" : "top"
  }

  // ---- The Excalidraw bar stays below the floating toolbar -------------------

  private bar(): HTMLElement | null {
    return this.options.stage.querySelector<HTMLElement>(".excalidraw .App-menu_top")
  }

  private layout(): void {
    this.frame = 0
    const bar = this.bar()
    if (!bar) return
    const rect = bar.getBoundingClientRect()
    // The rect holds the shift that is on now. Take it out to get the home place.
    const home: Rect = { left: rect.left, right: rect.right, top: rect.top - this.shift, bottom: rect.bottom - this.shift }
    const cover = this.floatingOn && this.floating.visible ? this.floating.element.getBoundingClientRect() : null
    const next = barShift(home, cover ? { left: cover.left, right: cover.right, top: cover.top, bottom: cover.bottom } : null)
    if (next === this.shift) return
    this.shift = next
    this.options.stage.style.setProperty("--bar-shift", `${next}px`)
  }

  private schedule = (): void => {
    if (!this.frame) this.frame = requestAnimationFrame(() => this.layout())
  }

  private watch(): void {
    const resize = new ResizeObserver(this.schedule)
    resize.observe(this.floating.element)
    resize.observe(this.options.stage)
    const style = new MutationObserver(this.schedule)
    style.observe(this.floating.element, { attributes: true, attributeFilter: ["style", "hidden", "data-vertical", "data-folded"] })
    // WHY a child list watch on the stage: Excalidraw builds its bar after the mount.
    style.observe(this.options.stage, { childList: true, subtree: true })
    window.addEventListener("resize", this.schedule)
    this.watchers.push(() => resize.disconnect(), () => style.disconnect(), () => window.removeEventListener("resize", this.schedule))
  }

  destroy(): void {
    cancelAnimationFrame(this.frame)
    for (const stop of this.watchers.splice(0)) stop()
    this.stopCopy()
    this.toolbar.destroy()
    this.floating.destroy()
    this.options.status.stop()
  }
}
