import { requestFit, watchBuildBadge } from "../app/build-badge"
import { icon, type IconName } from "../app/icons"
import { addPin, removePin, type PinResult, type PinStore } from "../app/pins"
import { colorName } from "../app/presets"
import type { InkTool } from "../ink/stroke-model"
import type { Tool, ToolPrefs } from "../app/prefs"
import { SIZE_RANGES, type SizedTool } from "../app/sizes"
import { shownParts, type BarContext, type BarPart, type ToolbarButtonId } from "../app/toolbar-buttons"
import { TOOLBAR_PARTS, type ToolbarOrder } from "../app/toolbar-order"
import { ColorPicker } from "./color-picker"
import { PinBar } from "./pin-bar"
import { SizeSlider } from "./size-slider"
import { placeToolbarPopup } from "./toolbar-popup"

// The top bar of the PDF view (Q-A 13.4 lines 1 to 4). Every button shows an
// icon. Its name is in the title (the Macs show it when the pointer rests) and
// in the aria-label. The parts of the bar:
// - the side panel button, Files, the three tools and the eraser mode,
// - Undo, Redo, Fit, the page number, the bookmark button, the search button,
// - the color button with the pinned colors, the size slider and Lock,
// - the sync status, the cog, the fold button and the button that hides the bar.
//
// Which parts show is one pure rule (app/toolbar-buttons.ts): the choice of
// Settings, Toolbar, Lock, the folded bar and the eraser all feed it.
//
// Lock (Q-A 7.4 line 2): the tools, the colors, the size, Undo and Redo hide.
// The page number, the bookmark button and the search button stay: they do not
// draw. The size, Lock, the fold and the hidden bar are tool states, not settings.

export interface ToolbarActions {
  export(): void
  picture(): void
  back(): void
  change(prefs: ToolPrefs): void
  undo(): void
  redo(): void
  fitWidth(): void
  lock(locked: boolean): void
  fold(folded: boolean): void
  hide(): void
  sidePanel(): void
  toolPanel(): void
  bookmark(): void
  // The user typed a page number (from 1) in the page number field.
  goToNumber(number: number): void
  // The user tapped a tool button, also the one that is on already. The diagram
  // view needs it to turn its tool on again (unit 4.9). The PDF view leaves it out.
  pick?(tool: Tool): void
}

export interface ToolbarConfig {
  prefs: ToolPrefs
  locked: boolean
  folded: boolean
  hidden: ReadonlySet<ToolbarButtonId>
  order: ToolbarOrder
  pins: PinStore
  // The sync status element (a compact dot) and the cog button.
  status: HTMLElement
  settings: HTMLButtonElement
  floating?: readonly ToolbarButtonId[]
  // The diagram view (unit 4.9) uses "diagram": the PDF-only parts hide.
  context?: BarContext
  // True when no tool of the bar is on, so no tool button shows as pressed.
  // The diagram view starts idle and Excalidraw has its own tool (Q-A 2:3.3).
  idle?: boolean
  // The build commit (unit 4.12 part B, Q-A 2:14.3). Only the top bar of a PDF gets it.
  // It sits at the right end of the right group and hides before any button moves.
  badge?: HTMLElement
  // The title of the Export button. A figure that writes its "(ink).png" copy says "Export PNG"
  // (unit 4.14, Q-A 3:3.4). The default is "Export PDF".
  exportName?: string
}

function button(name: string, className: string, iconName: IconName | null): HTMLButtonElement {
  const el = document.createElement("button")
  el.type = "button"
  el.className = className
  el.title = name
  el.setAttribute("aria-label", name)
  if (iconName) el.append(icon(iconName))
  return el
}

export class Toolbar {
  readonly element: HTMLElement
  private prefs: ToolPrefs
  private locked: boolean
  private folded: boolean
  private hidden: ReadonlySet<ToolbarButtonId>
  private order: ToolbarOrder
  private arrangement = ""
  private readonly pins: PinStore
  private readonly parts = new Map<BarPart, HTMLElement[]>()
  private readonly toolButtons = new Map<Tool, HTMLButtonElement>()
  private readonly modeButton: HTMLButtonElement
  private readonly colorButton: HTMLButtonElement
  private readonly foldButton: HTMLButtonElement
  private readonly lockButton: HTMLButtonElement
  private readonly fitButton: HTMLButtonElement
  private readonly slider: SizeSlider
  private readonly undoButton: HTMLButtonElement
  private readonly redoButton: HTMLButtonElement
  private readonly sideButton: HTMLButtonElement
  private readonly searchButton: HTMLButtonElement
  private readonly bookmarkButton: HTMLButtonElement
  private readonly pageButton: HTMLButtonElement
  private readonly pageInput: HTMLInputElement
  private readonly pinBar: PinBar
  private readonly picker: ColorPicker
  private readonly stopPins: () => void
  private pageCount = 0
  private pageNumber = 0
  private floating: readonly ToolbarButtonId[] | undefined
  private readonly context: BarContext | undefined
  private idle: boolean
  private readonly badge: HTMLElement | undefined
  private sizePopup: HTMLElement | null = null
  private stopSizePopup: (() => void) | null = null

  constructor(
    config: ToolbarConfig,
    readonly actions: ToolbarActions,
  ) {
    this.prefs = config.prefs
    this.locked = config.locked
    this.folded = config.folded
    this.hidden = config.hidden
    this.order = config.order
    this.pins = config.pins
    this.floating = config.floating
    this.context = config.context
    this.idle = config.idle ?? false
    const bar = document.createElement("header")
    bar.className = this.floating ? "floating-tools" : "view-bar"
    this.badge = this.floating ? undefined : config.badge
    if (this.badge) watchBuildBadge(this.badge, bar)
    const put = (part: BarPart, el: HTMLElement): HTMLElement => {
      this.parts.set(part, [...(this.parts.get(part) ?? []), el])
      bar.append(el)
      return el
    }

    this.sideButton = button("Side panel: pages, contents, bookmarks", "bar-button side-toggle", "sidebar")
    this.sideButton.dataset["action"] = "side-panel"
    this.sideButton.addEventListener("click", () => actions.sidePanel())
    put("side-panel", this.sideButton)
    const back = button("Back to the files", "bar-button back", "back")
    back.dataset["action"] = "back"
    back.addEventListener("click", () => actions.back())
    put("files", back)

    for (const [tool, name, iconName] of [
      ["pen", "Pen", "pen"],
      ["highlighter", "Highlighter", "highlighter"],
      ["eraser", "Eraser", "eraser"],
      ["lasso", "Lasso", "lasso"],
      ["select-text", "Select text", "selectText"],
      ["text", "Text box", "text"],
      ["comment", "Comment", "comment"],
    ] as const) {
      const el = button(name, "bar-button tool", iconName)
      el.dataset["tool"] = tool
      el.addEventListener("click", () => {
        this.update({ ...this.prefs, tool })
        actions.pick?.(tool)
      })
      this.toolButtons.set(tool, el)
      put(tool, el)
    }
    const picture = button("Picture", "bar-button", "picture")
    picture.dataset["action"] = "picture"
    picture.addEventListener("click", () => actions.picture())
    put("picture", picture)
    this.modeButton = button("Eraser mode", "bar-button mode", null)
    this.modeButton.dataset["action"] = "eraser-mode"
    this.modeButton.addEventListener("click", () => this.update({ ...this.prefs, eraserMode: this.prefs.eraserMode === "whole" ? "part" : "whole" }))
    put("eraser-mode", this.modeButton)

    this.undoButton = button("Undo", "bar-button", "undo")
    this.undoButton.dataset["action"] = "undo"
    this.undoButton.addEventListener("click", () => actions.undo())
    put("undo", this.undoButton)
    this.redoButton = button("Redo", "bar-button", "redo")
    this.redoButton.dataset["action"] = "redo"
    this.redoButton.addEventListener("click", () => actions.redo())
    put("redo", this.redoButton)

    this.fitButton = button("Fit width", "bar-button fit", "fit")
    this.fitButton.dataset["action"] = "fit"
    this.fitButton.addEventListener("click", () => actions.fitWidth())
    put("fit", this.fitButton)

    // The page number "12 / 240". A tap turns it into a field for a number.
    const pages = document.createElement("div")
    pages.className = "bar-group page-group"
    this.pageButton = button("Go to a page", "bar-button page-number", null)
    this.pageButton.dataset["action"] = "page-number"
    this.pageButton.addEventListener("click", () => this.editPageNumber())
    this.pageInput = document.createElement("input")
    this.pageInput.type = "text"
    this.pageInput.inputMode = "numeric"
    this.pageInput.className = "page-input"
    this.pageInput.setAttribute("aria-label", "Page number")
    this.pageInput.hidden = true
    this.pageInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        const number = Number.parseInt(this.pageInput.value, 10)
        this.closePageInput()
        if (Number.isFinite(number)) actions.goToNumber(number)
      } else if (event.key === "Escape") {
        event.stopPropagation()
        this.closePageInput()
      }
    })
    this.pageInput.addEventListener("blur", () => this.closePageInput())
    pages.append(this.pageButton, this.pageInput)
    put("page-number", pages)
    this.bookmarkButton = button("Bookmark this page", "bar-button bookmark", "bookmark")
    this.bookmarkButton.dataset["action"] = "bookmark"
    this.bookmarkButton.addEventListener("click", () => actions.bookmark())
    put("bookmark", this.bookmarkButton)

    this.searchButton = button("Search in this PDF", "bar-button search-toggle", "search")
    this.searchButton.dataset["action"] = "tool-panel"
    this.searchButton.addEventListener("click", () => actions.toolPanel())
    put("search", this.searchButton)
    const exportButton = button(config.exportName ?? "Export PDF", "bar-button", "export")
    exportButton.dataset["action"] = "toolbar-export"
    exportButton.addEventListener("click", () => actions.export())
    put("export", exportButton)

    // The color button and the pinned colors. The picker opens under the button.
    this.picker = new ColorPicker({
      color: () => this.colorNow(),
      pick: (color) => this.setColor(color),
      pinState: () => this.pinChange().result,
      pin: () => this.pinNow(),
    })
    this.colorButton = button("Color", "bar-button color-button", null)
    this.colorButton.dataset["action"] = "color"
    this.colorButton.setAttribute("aria-haspopup", "dialog")
    this.colorButton.addEventListener("click", () => {
      if (this.picker.isOpen) this.picker.close()
      else this.picker.open(this.colorButton)
      this.colorButton.setAttribute("aria-expanded", String(this.picker.isOpen))
    })
    put("color", this.colorButton)
    this.pinBar = new PinBar({
      pins: () => this.pinsNow(),
      current: () => this.colorNow(),
      choose: (color) => this.setColor(color),
      remove: (color) => this.unpin(color),
    })
    put("pins", this.pinBar.element)
    this.stopPins = this.pins.onPinsChange(() => {
      this.pinBar.render()
      this.picker.refresh()
    })

    this.slider = new SizeSlider((value) => this.setSize(value))
    if (this.floating) {
      const size = button("Size", "bar-button", "size")
      size.dataset["action"] = "floating-size"
      size.addEventListener("click", () => this.openSize(size))
      put("size", size)
    } else put("size", this.slider.element)

    this.lockButton = button("Lock", "bar-button lock", null)
    this.lockButton.dataset["action"] = "lock"
    this.lockButton.addEventListener("click", () => {
      this.locked = !this.locked
      this.render()
      actions.lock(this.locked)
    })
    put("lock", this.lockButton)

    this.parts.set("sync", [config.status])
    this.parts.set("settings", [config.settings])
    this.foldButton = button("Fold the toolbar", "bar-button fold-bar", null)
    this.foldButton.dataset["action"] = "fold-toolbar"
    this.foldButton.addEventListener("click", () => {
      this.folded = !this.folded
      this.render()
      actions.fold(this.folded)
    })
    const hide = button("Hide the toolbar", "bar-button hide-bar", "up")
    hide.dataset["action"] = "hide-toolbar"
    hide.addEventListener("click", () => actions.hide())
    this.parts.set("fold", [this.foldButton])
    this.parts.set("hide", [hide])

    // WHY: a toolbar button must not keep the focus after a tap. The next
    // stylus contact on the page then starts from a clean state (Q-A 6.2).
    bar.addEventListener("click", () => {
      const focused = document.activeElement
      if (focused instanceof HTMLButtonElement && bar.contains(focused)) focused.blur()
    })
    this.element = bar
    this.render()
  }

  get current(): ToolPrefs {
    return this.prefs
  }

  destroy(): void {
    this.stopPins()
    this.picker.close()
    this.closeSize()
  }

  setCurrent(prefs: ToolPrefs): void { this.prefs = prefs; this.render() }
  setLocked(locked: boolean): void { this.locked = locked; this.render() }
  setIdle(idle: boolean): void {
    if (idle === this.idle) return
    this.idle = idle
    this.render()
  }
  setFloating(buttons: readonly ToolbarButtonId[]): void { this.floating = buttons; this.render() }

  private closeSize(): void {
    this.stopSizePopup?.()
    this.stopSizePopup = null
    this.sizePopup?.remove()
    this.sizePopup = null
  }

  private openSize(anchor: HTMLElement): void {
    if (this.sizePopup) return this.closeSize()
    this.picker.close()
    const box = document.createElement("div")
    box.className = "floating-size-popup"
    box.setAttribute("role", "dialog")
    box.setAttribute("aria-label", "Size")
    box.append(this.slider.element)
    document.body.append(box)
    this.sizePopup = box
    placeToolbarPopup(box, anchor)
    const outside = (event: Event): void => { if (!box.contains(event.target as Node) && !anchor.contains(event.target as Node)) this.closeSize() }
    const key = (event: KeyboardEvent): void => { if (event.key === "Escape") { event.stopPropagation(); this.closeSize() } }
    const resize = (): void => this.closeSize()
    const timer = window.setTimeout(() => document.addEventListener("pointerdown", outside, true), 0)
    window.addEventListener("resize", resize)
    document.addEventListener("keydown", key, true)
    this.stopSizePopup = () => { clearTimeout(timer); document.removeEventListener("pointerdown", outside, true); document.removeEventListener("keydown", key, true); window.removeEventListener("resize", resize) }
  }

  // The buttons that Settings, Toolbar hides.
  setHiddenButtons(hidden: ReadonlySet<ToolbarButtonId>): void {
    this.hidden = hidden
    this.render()
  }

  setOrder(order: ToolbarOrder): void { this.order = order; this.render() }

  setFolded(folded: boolean): void {
    if (folded === this.folded) return
    this.folded = folded
    this.render()
  }

  closePicker(): void {
    this.picker.close()
    this.closeSize()
  }

  setHistory(canUndo: boolean, canRedo: boolean): void {
    this.undoButton.disabled = !canUndo
    this.redoButton.disabled = !canRedo
  }

  // WHY the zoom in the title: the bar has no room for a label of the zoom.
  setZoom(zoom: number, canReturn = false): void {
    const text = `${canReturn ? "Return to the previous zoom" : "Fit width"} (zoom ${Math.round(zoom * 100)}%)`
    this.fitButton.dataset["return"] = String(canReturn)
    this.fitButton.replaceChildren(icon("fit"))
    if (canReturn) {
      const mark = document.createElement("span")
      mark.className = "fit-back-mark"
      mark.textContent = "↶"
      mark.setAttribute("aria-hidden", "true")
      this.fitButton.append(mark)
    }
    this.fitButton.title = text
    this.fitButton.setAttribute("aria-label", text)
  }

  // The page at the reading line: its place from 1 and the count of pages.
  setPosition(number: number, count: number): void {
    this.pageNumber = number
    this.pageCount = count
    this.pageButton.textContent = `${number} / ${count}`
    this.pageButton.dataset["number"] = String(number)
    this.pageButton.dataset["count"] = String(count)
  }

  setBookmarked(bookmarked: boolean): void {
    this.bookmarkButton.replaceChildren(icon(bookmarked ? "bookmarked" : "bookmark"))
    this.bookmarkButton.setAttribute("aria-pressed", String(bookmarked))
    this.bookmarkButton.title = bookmarked ? "Remove the bookmark of this page" : "Bookmark this page"
    this.bookmarkButton.setAttribute("aria-label", this.bookmarkButton.title)
  }

  setPanels(side: boolean, tool: boolean): void {
    this.sideButton.setAttribute("aria-pressed", String(side))
    this.searchButton.setAttribute("aria-pressed", String(tool))
  }

  private editPageNumber(): void {
    this.pageButton.hidden = true
    this.pageInput.hidden = false
    this.pageInput.value = String(this.pageNumber)
    this.pageInput.focus()
    this.pageInput.select()
  }

  private closePageInput(): void {
    if (this.pageInput.hidden) return
    this.pageInput.hidden = true
    this.pageButton.hidden = false
  }

  // ---- Color and pins -----------------------------------------------------

  // The tool whose color the bar shows. The eraser, the lasso and the comment
  // have no color, and their colors are never asked for: the color parts hide
  // with them. The text tool takes the pen colors. The select text tool takes
  // the highlighter colors and keeps its own last pick.
  private get colorSlot(): "pen" | "highlighter" | "text" | "selectText" {
    switch (this.prefs.tool) {
      case "highlighter":
        return "highlighter"
      case "text":
        return "text"
      case "select-text":
        return "selectText"
      default:
        return "pen"
    }
  }

  private get inkTool(): InkTool {
    const slot = this.colorSlot
    return slot === "highlighter" || slot === "selectText" ? "highlighter" : "pen"
  }

  private colorNow(): string {
    return this.prefs[this.colorSlot].color
  }

  private pinsNow(): string[] {
    return this.pins.pins(this.inkTool)
  }

  private pinChange(): { pins: string[]; result: PinResult } {
    return addPin(this.pinsNow(), this.colorNow())
  }

  private setColor(color: string): void {
    const slot = this.colorSlot
    this.update({ ...this.prefs, [slot]: { ...this.prefs[slot], color } })
  }

  private pinNow(): void {
    const change = this.pinChange()
    if (change.result === "added") this.pins.setPins(this.inkTool, change.pins)
  }

  private unpin(color: string): void {
    const pins = this.pinsNow()
    const next = removePin(pins, color)
    if (next.length !== pins.length) this.pins.setPins(this.inkTool, next)
  }

  // ---- Size and drawing ---------------------------------------------------

  // The tool that the size slider shows. The lasso, the select text tool and
  // the comment have no slider, so the value is never used for them.
  private get sizeTool(): SizedTool {
    const { tool } = this.prefs
    return tool === "lasso" || tool === "select-text" || tool === "comment" ? "pen" : tool
  }

  private setSize(value: number): void {
    const tool = this.sizeTool
    const next: ToolPrefs = tool === "eraser" ? { ...this.prefs, eraserSize: value } : { ...this.prefs, [tool]: { ...this.prefs[tool], width: value } }
    this.prefs = next
    this.render()
    this.actions.change(next)
  }

  private update(prefs: ToolPrefs): void {
    this.prefs = prefs
    this.render()
    this.actions.change(prefs)
  }

  private render(): void {
    this.arrange()
    const { tool } = this.prefs
    const locked = this.locked
    const shown = shownParts({ hidden: this.hidden, locked, folded: this.folded, tool, ...(this.context ? { context: this.context } : {}) })
    for (const [part, els] of this.parts) for (const el of els) el.hidden = !shown.has(part)
    this.element.classList.toggle("locked", locked)
    this.element.classList.toggle("folded", this.folded)

    this.lockButton.replaceChildren(icon(locked ? "lock" : "unlock"))
    this.lockButton.setAttribute("aria-pressed", String(locked))
    this.lockButton.title = locked ? "Lock is on: nothing draws. Tap to draw again." : "Lock: view only, nothing draws"
    this.lockButton.setAttribute("aria-label", this.lockButton.title)

    this.foldButton.replaceChildren(icon(this.folded ? "unfold" : "fold"))
    this.foldButton.title = this.folded ? "Unfold the toolbar" : "Fold the toolbar"
    this.foldButton.setAttribute("aria-label", this.foldButton.title)
    this.foldButton.setAttribute("aria-pressed", String(this.folded))

    for (const [key, el] of this.toolButtons) el.setAttribute("aria-pressed", String(!this.idle && key === tool))
    const whole = this.prefs.eraserMode === "whole"
    this.modeButton.replaceChildren(icon(whole ? "eraserWhole" : "eraserPart"))
    this.modeButton.title = whole ? "Eraser mode: whole stroke. Tap to erase part of a stroke." : "Eraser mode: part of a stroke. Tap to erase the whole stroke."
    this.modeButton.setAttribute("aria-label", this.modeButton.title)

    const sized = this.sizeTool
    this.slider.show(SIZE_RANGES[sized], sized === "eraser" ? this.prefs.eraserSize : this.prefs[sized].width)

    if (tool !== "eraser" && tool !== "comment") {
      const color = this.colorNow()
      this.colorButton.style.setProperty("--swatch", color)
      this.colorButton.title = `Color: ${colorName(color)}`
      this.colorButton.setAttribute("aria-label", this.colorButton.title)
      this.pinBar.render()
      this.picker.refresh()
    }
    if (!shown.has("color")) {
      this.picker.close()
      this.colorButton.setAttribute("aria-expanded", "false")
    }
    if (!shown.has("size")) this.closeSize()
  }

  private arrange(): void {
    const key = this.floating ? JSON.stringify(this.floating) : this.folded ? `folded-${this.prefs.tool}` : JSON.stringify(this.order)
    // WHY: moving a pressed slider into a new group loses its pointer capture.
    if (key === this.arrangement) return
    this.arrangement = key
    const groups: HTMLElement[] = []
    const append = (group: HTMLElement, id: BarPart): void => {
      for (const element of this.parts.get(id) ?? []) group.append(element)
      if (id === "color" && !this.folded) for (const element of this.parts.get("pins") ?? []) group.append(element)
      if (id === "eraser") for (const element of this.parts.get("eraser-mode") ?? []) group.append(element)
    }
    if (this.floating) {
      const group = document.createElement("span")
      group.className = "floating-buttons"
      // WHY the pins here: the floating bar shows the pinned colors right after Color,
      // as the top bar does. Without them a new pin showed nowhere when only the
      // floating bar was on (unit 4.10 line 1, Q-A 2:8.4).
      for (const id of this.floating) {
        for (const element of this.parts.get(id) ?? []) group.append(element)
        if (id === "color") for (const element of this.parts.get("pins") ?? []) group.append(element)
      }
      groups.push(group)
    } else if (this.folded) {
      const group = document.createElement("span")
      group.className = "bar-part bar-folded"
      for (const id of [this.prefs.tool, "color", "undo", "fold"] as BarPart[]) append(group, id)
      groups.push(group)
    } else {
      for (const part of TOOLBAR_PARTS) {
        const group = document.createElement("span")
        group.className = `bar-part bar-${part}`
        group.dataset["toolbarPart"] = part
        for (const id of this.order[part]) append(group, id)
        groups.push(group)
      }
      // WHY the last item of the bar: it is at the right end at every width, and it is the item
      // that wraps to a row of its own when the row is full. So no button changes its row.
      // It is no part of the order that Settings, Toolbar sets (Q-A 2:14.3 line 1).
      if (this.badge) groups.push(this.badge)
    }
    this.element.replaceChildren(...groups)
    // WHY: the new groups can change the rows. The fit shows or hides the badge again.
    if (this.badge) requestFit(this.badge)
  }
}
