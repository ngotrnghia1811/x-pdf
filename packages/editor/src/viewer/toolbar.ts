import { colorsOf, WIDTH_NAMES, WIDTHS } from "../app/presets"
import type { Tool, ToolPrefs } from "../app/prefs"

// The top bar of the PDF view: Back, the three tools, the eraser mode, the
// colors and widths of the current tool, Undo, Redo, and the zoom.

export interface ToolbarActions {
  back(): void
  change(prefs: ToolPrefs): void
  undo(): void
  redo(): void
  fitWidth(): void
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
  private readonly modeButton: HTMLButtonElement
  private readonly swatches: HTMLElement
  private readonly widths: HTMLElement
  private readonly undoButton: HTMLButtonElement
  private readonly redoButton: HTMLButtonElement
  private readonly zoomLabel: HTMLElement

  constructor(
    private prefs: ToolPrefs,
    private readonly actions: ToolbarActions,
  ) {
    const bar = document.createElement("header")
    bar.className = "view-bar"
    const back = button("‹ Files", "bar-button back", "Back to the files")
    back.dataset["action"] = "back"
    back.addEventListener("click", () => actions.back())
    bar.append(back)

    const tools = document.createElement("div")
    tools.className = "bar-group"
    for (const [tool, label] of [
      ["pen", "Pen"],
      ["highlighter", "Highlighter"],
      ["eraser", "Eraser"],
    ] as const) {
      const el = button(label, "bar-button tool")
      el.dataset["tool"] = tool
      el.addEventListener("click", () => this.update({ ...this.prefs, tool }))
      this.toolButtons.set(tool, el)
      tools.append(el)
    }
    this.modeButton = button("", "bar-button mode")
    this.modeButton.dataset["action"] = "eraser-mode"
    this.modeButton.addEventListener("click", () => this.update({ ...this.prefs, eraserMode: this.prefs.eraserMode === "whole" ? "part" : "whole" }))
    tools.append(this.modeButton)
    bar.append(tools)

    this.swatches = document.createElement("div")
    this.swatches.className = "bar-group swatches"
    this.widths = document.createElement("div")
    this.widths.className = "bar-group widths"
    bar.append(this.swatches, this.widths)

    const history = document.createElement("div")
    history.className = "bar-group"
    this.undoButton = button("Undo", "bar-button")
    this.undoButton.dataset["action"] = "undo"
    this.undoButton.addEventListener("click", () => actions.undo())
    this.redoButton = button("Redo", "bar-button")
    this.redoButton.dataset["action"] = "redo"
    this.redoButton.addEventListener("click", () => actions.redo())
    history.append(this.undoButton, this.redoButton)
    bar.append(history)

    const zoom = document.createElement("div")
    zoom.className = "bar-group"
    const fit = button("Fit", "bar-button", "Fit width")
    fit.dataset["action"] = "fit"
    fit.addEventListener("click", () => actions.fitWidth())
    this.zoomLabel = document.createElement("span")
    this.zoomLabel.className = "zoom-label"
    zoom.append(fit, this.zoomLabel)
    bar.append(zoom)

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

  private update(prefs: ToolPrefs): void {
    this.prefs = prefs
    this.render()
    this.actions.change(prefs)
  }

  private render(): void {
    const { tool } = this.prefs
    for (const [key, el] of this.toolButtons) el.setAttribute("aria-pressed", String(key === tool))
    this.modeButton.hidden = tool !== "eraser"
    this.modeButton.textContent = this.prefs.eraserMode === "whole" ? "Whole stroke" : "Part of stroke"
    this.modeButton.title = "Eraser mode: tap to change"
    this.swatches.replaceChildren()
    this.widths.replaceChildren()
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
    WIDTHS[tool].forEach((width, i) => {
      const name = WIDTH_NAMES[i] ?? ""
      const el = button("", "bar-button width", name)
      el.dataset["width"] = String(width)
      const dot = document.createElement("span")
      dot.className = "width-dot"
      dot.style.setProperty("--dot", `${4 + i * 4}px`)
      el.append(dot)
      el.setAttribute("aria-pressed", String(width === current.width))
      el.addEventListener("click", () => this.update({ ...this.prefs, [tool]: { ...current, width } }))
      this.widths.append(el)
    })
  }
}
