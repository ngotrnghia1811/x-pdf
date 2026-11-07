import { icon } from "../app/icons"
import { colorsOf } from "../app/presets"
import type { Tool, ToolPrefs } from "../app/prefs"
import { SIZE_RANGES } from "../app/sizes"
import { SizeSlider } from "./size-slider"

// The top bar of the PDF view: Back, the three tools, the eraser mode, the
// colors and the size of the current tool, Undo, Redo, the zoom, Lock, the
// sync status, the cog, and the button that hides the bar.
//
// Lock (Q-A 7.4 line 2): the tools, the colors, the size, Undo and Redo hide.
// The size, Lock and the hidden bar are tool states, not settings (Q-A 7.4).

export interface ToolbarActions {
  back(): void
  change(prefs: ToolPrefs): void
  undo(): void
  redo(): void
  fitWidth(): void
  lock(locked: boolean): void
  hide(): void
}

function button(label: string, className: string, title = label): HTMLButtonElement {
  const el = document.createElement("button")
  el.type = "button"
  el.className = className
  el.textContent = label
  el.title = title
  el.setAttribute("aria-label", title)
  return el
}

export class Toolbar {
  readonly element: HTMLElement
  private readonly toolButtons = new Map<Tool, HTMLButtonElement>()
  private readonly tools: HTMLElement
  private readonly modeButton: HTMLButtonElement
  private readonly swatches: HTMLElement
  private readonly slider: SizeSlider
  private readonly history: HTMLElement
  private readonly undoButton: HTMLButtonElement
  private readonly redoButton: HTMLButtonElement
  private readonly lockButton: HTMLButtonElement
  private readonly zoomLabel: HTMLElement
  private scale = 1 // CSS px per page unit, for the size preview

  constructor(
    private prefs: ToolPrefs,
    private locked: boolean,
    private readonly actions: ToolbarActions,
    endElement?: HTMLElement,
  ) {
    const bar = document.createElement("header")
    bar.className = "view-bar"
    const back = button("‹ Files", "bar-button back", "Back to the files")
    back.dataset["action"] = "back"
    back.addEventListener("click", () => actions.back())
    bar.append(back)

    this.tools = document.createElement("div")
    this.tools.className = "bar-group"
    for (const [tool, label] of [
      ["pen", "Pen"],
      ["highlighter", "Highlighter"],
      ["eraser", "Eraser"],
    ] as const) {
      const el = button(label, "bar-button tool")
      el.dataset["tool"] = tool
      el.addEventListener("click", () => this.update({ ...this.prefs, tool }))
      this.toolButtons.set(tool, el)
      this.tools.append(el)
    }
    this.modeButton = button("", "bar-button mode")
    this.modeButton.dataset["action"] = "eraser-mode"
    this.modeButton.addEventListener("click", () => this.update({ ...this.prefs, eraserMode: this.prefs.eraserMode === "whole" ? "part" : "whole" }))
    this.tools.append(this.modeButton)

    this.swatches = document.createElement("div")
    this.swatches.className = "bar-group swatches"
    this.slider = new SizeSlider((value) => this.setSize(value))

    this.history = document.createElement("div")
    this.history.className = "bar-group"
    this.undoButton = button("Undo", "bar-button")
    this.undoButton.dataset["action"] = "undo"
    this.undoButton.addEventListener("click", () => actions.undo())
    this.redoButton = button("Redo", "bar-button")
    this.redoButton.dataset["action"] = "redo"
    this.redoButton.addEventListener("click", () => actions.redo())
    this.history.append(this.undoButton, this.redoButton)

    const zoom = document.createElement("div")
    zoom.className = "bar-group"
    const fit = button("Fit", "bar-button", "Fit width")
    fit.dataset["action"] = "fit"
    fit.addEventListener("click", () => actions.fitWidth())
    this.zoomLabel = document.createElement("span")
    this.zoomLabel.className = "zoom-label"
    zoom.append(fit, this.zoomLabel)

    this.lockButton = button("", "bar-button lock")
    this.lockButton.dataset["action"] = "lock"
    this.lockButton.addEventListener("click", () => {
      this.locked = !this.locked
      this.render()
      actions.lock(this.locked)
    })

    // The end of the bar: the sync status and the cog from main.ts, then Hide.
    const end = endElement ?? document.createElement("span")
    end.classList.add("bar-end")
    const hide = button("", "bar-button hide-bar", "Hide the toolbar")
    hide.dataset["action"] = "hide-toolbar"
    hide.append(icon("up"))
    hide.addEventListener("click", () => actions.hide())
    end.append(hide)

    bar.append(this.tools, this.swatches, this.slider.element, this.history, zoom, this.lockButton, end)

    // WHY: a toolbar button must not keep the focus after a tap. The next
    // stylus contact on the page then starts from a clean state (Q-A 6.2).
    bar.addEventListener("click", () => {
      const focused = document.activeElement
      if (focused instanceof HTMLElement && bar.contains(focused)) focused.blur()
    })
    this.element = bar
    this.render()
  }

  get current(): ToolPrefs {
    return this.prefs
  }

  setHistory(canUndo: boolean, canRedo: boolean): void {
    this.undoButton.disabled = !canUndo
    this.redoButton.disabled = !canRedo
  }

  setZoom(zoom: number): void {
    this.zoomLabel.textContent = `${Math.round(zoom * 100)}%`
  }

  // CSS px per page unit of the view now. The size preview uses it.
  setScale(scale: number): void {
    this.scale = scale
    this.paintPreview()
  }

  private setSize(value: number): void {
    const { tool } = this.prefs
    const next: ToolPrefs = tool === "eraser" ? { ...this.prefs, eraserSize: value } : { ...this.prefs, [tool]: { ...this.prefs[tool], width: value } }
    this.prefs = next
    this.paintPreview()
    this.actions.change(next)
  }

  private update(prefs: ToolPrefs): void {
    this.prefs = prefs
    this.render()
    this.actions.change(prefs)
  }

  private paintPreview(): void {
    const { tool } = this.prefs
    if (tool === "eraser") this.slider.preview("#6e6e73", this.prefs.eraserSize * 2, true)
    else this.slider.preview(this.prefs[tool].color, this.prefs[tool].width * this.scale, false)
  }

  private render(): void {
    const { tool } = this.prefs
    const locked = this.locked
    this.element.classList.toggle("locked", locked)
    this.lockButton.replaceChildren(icon(locked ? "lock" : "unlock"), document.createTextNode(locked ? "Locked" : "Lock"))
    this.lockButton.setAttribute("aria-pressed", String(locked))
    this.lockButton.title = locked ? "Lock is on: nothing draws. Tap to draw again." : "Lock: view only, nothing draws"
    this.lockButton.setAttribute("aria-label", this.lockButton.title)
    this.tools.hidden = locked
    this.history.hidden = locked
    this.slider.element.hidden = locked
    this.swatches.hidden = locked || tool === "eraser"
    for (const [key, el] of this.toolButtons) el.setAttribute("aria-pressed", String(key === tool))
    this.modeButton.hidden = tool !== "eraser"
    this.modeButton.textContent = this.prefs.eraserMode === "whole" ? "Whole stroke" : "Part of stroke"
    this.modeButton.title = "Eraser mode: tap to change"
    this.slider.show(SIZE_RANGES[tool], tool === "eraser" ? this.prefs.eraserSize : this.prefs[tool].width)
    this.paintPreview()
    this.swatches.replaceChildren()
    if (tool === "eraser") return
    const current = this.prefs[tool]
    for (const swatch of colorsOf(tool)) {
      const el = button("", "bar-button swatch", swatch.name)
      el.dataset["color"] = swatch.color
      el.style.setProperty("--swatch", swatch.color)
      el.setAttribute("aria-pressed", String(swatch.color === current.color))
      el.addEventListener("click", () => this.update({ ...this.prefs, [tool]: { ...current, color: swatch.color } }))
      this.swatches.append(el)
    }
  }
}
