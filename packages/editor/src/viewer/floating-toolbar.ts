import { icon } from "../app/icons"
import { floatingFraction, floatingPlace, type FloatingPrefs } from "../app/floating-prefs"
import { loadFloatingPrefs, saveFloatingPrefs, type ToolPrefs } from "../app/prefs"
import { TOOLBAR_BUTTONS } from "../app/toolbar-buttons"
import { kindFromPointer } from "../input/contact-kind"
import { Toolbar, type ToolbarActions, type ToolbarConfig } from "./toolbar"

export class FloatingToolbar {
  readonly element = document.createElement("aside")
  readonly toolbar: Toolbar
  private prefs = loadFloatingPrefs()
  private readonly unfold: HTMLButtonElement
  private readonly observer: ResizeObserver
  private drag: { id: number; x: number; y: number; left: number; top: number } | null = null
  private tools: ToolPrefs
  private locked = false
  private placeFrame = 0

  constructor(config: ToolbarConfig, actions: ToolbarActions) {
    this.tools = config.prefs
    this.element.className = "floating-toolbar"
    this.element.dataset["noDraw"] = "1"
    this.element.setAttribute("aria-label", "Floating toolbar")
    this.toolbar = new Toolbar({ ...config, folded: false, hidden: new Set(), floating: this.buttons() }, actions)
    const make = (name: string, action: string, image: "move" | "rotate" | "fold"): HTMLButtonElement => {
      const button = document.createElement("button")
      button.type = "button"
      button.className = "bar-button"
      button.dataset["action"] = action
      button.title = name
      button.setAttribute("aria-label", name)
      button.append(icon(image))
      return button
    }
    const grip = make("Move the floating toolbar", "floating-grip", "move")
    const rotate = make("Rotate the floating toolbar", "floating-rotate", "rotate")
    const fold = make("Fold the floating toolbar", "floating-fold", "fold")
    const controls = document.createElement("div")
    controls.className = "floating-controls"
    controls.append(grip, rotate, fold)
    this.unfold = make("Unfold the floating toolbar", "floating-unfold", "fold")
    this.unfold.classList.add("floating-unfold")
    this.element.append(controls, this.toolbar.element, this.unfold)
    rotate.addEventListener("click", () => this.change({ ...this.prefs, vertical: !this.prefs.vertical }))
    fold.addEventListener("click", () => this.change({ ...this.prefs, folded: true }))
    this.unfold.addEventListener("click", () => this.change({ ...this.prefs, folded: false }))
    grip.addEventListener("pointerdown", (event) => {
      if (kindFromPointer({ pointerType: event.pointerType, width: event.width, height: event.height, x: event.clientX, y: event.clientY, time: event.timeStamp }) === "stylus" || event.button !== 0) return
      event.preventDefault()
      const rect = this.element.getBoundingClientRect()
      this.drag = { id: event.pointerId, x: event.clientX, y: event.clientY, left: rect.left, top: rect.top }
      this.toolbar.closePicker()
      try { grip.setPointerCapture(event.pointerId) } catch { /* Synthetic pointers have no capture. */ }
    })
    grip.addEventListener("pointermove", (event) => {
      if (!this.drag || this.drag.id !== event.pointerId) return
      const rect = this.element.getBoundingClientRect()
      this.prefs = { ...this.prefs, x: floatingFraction(this.drag.left + event.clientX - this.drag.x, rect.width, innerWidth), y: floatingFraction(this.drag.top + event.clientY - this.drag.y, rect.height, innerHeight) }
      this.place()
    })
    const end = (event: PointerEvent): void => {
      if (event.pointerId !== this.drag?.id) return
      this.drag = null
      saveFloatingPrefs(this.prefs)
      if (grip.hasPointerCapture(event.pointerId)) grip.releasePointerCapture(event.pointerId)
    }
    grip.addEventListener("pointerup", end)
    grip.addEventListener("pointercancel", end)
    grip.addEventListener("lostpointercapture", end)
    // WHY: this overlay never sends page input, including a stylus on its grip (Q-A 25.7).
    for (const type of ["pointerdown", "pointermove", "pointerup", "pointercancel", "wheel"]) this.element.addEventListener(type, (event) => event.stopPropagation())
    this.element.addEventListener("touchmove", (event) => event.preventDefault(), { passive: false })
    this.observer = new ResizeObserver(() => {
      cancelAnimationFrame(this.placeFrame)
      this.placeFrame = requestAnimationFrame(this.place)
    })
    this.observer.observe(this.element)
    window.addEventListener("resize", this.place)
    this.paint()
  }

  set(prefs: FloatingPrefs): void { this.prefs = prefs; this.toolbar.setFloating(this.buttons()); this.paint() }
  setCurrent(prefs: ToolPrefs): void { this.tools = prefs; this.toolbar.setCurrent(prefs); this.paintTool() }
  setLocked(locked: boolean): void { this.locked = locked; this.toolbar.setLocked(locked); this.paintTool() }
  setIdle(idle: boolean): void { this.toolbar.setIdle(idle) }
  // The bar is on screen: the floating toolbar is on and not folded to a dot.
  get visible(): boolean { return !this.element.hidden }
  destroy(): void { this.observer.disconnect(); cancelAnimationFrame(this.placeFrame); window.removeEventListener("resize", this.place); this.toolbar.destroy(); this.element.remove() }

  private buttons(): FloatingPrefs["buttons"] { return this.prefs.order.filter((id) => this.prefs.buttons.includes(id)) }
  private change(prefs: FloatingPrefs): void { this.prefs = prefs; saveFloatingPrefs(prefs); this.toolbar.closePicker(); this.paint() }
  private paintTool(): void {
    this.unfold.replaceChildren(icon(this.locked ? "lock" : TOOLBAR_BUTTONS.find((button) => button.id === this.tools.tool)?.icon ?? "pen"))
    const tool = this.tools.tool
    const color = tool === "highlighter" ? this.tools.highlighter.color : tool === "text" ? this.tools.text.color : tool === "select-text" ? this.tools.selectText.color : this.tools.pen.color
    this.unfold.style.setProperty("--tool-color", color)
    this.unfold.dataset["tool"] = tool
  }
  private paint(): void {
    this.element.hidden = !this.prefs.enabled
    this.element.dataset["vertical"] = String(this.prefs.vertical)
    this.element.dataset["folded"] = String(this.prefs.folded)
    this.unfold.hidden = !this.prefs.folded
    if (!this.prefs.enabled || this.prefs.folded) this.toolbar.closePicker()
    this.paintTool()
    this.place()
  }
  private readonly place = (): void => {
    if (this.element.hidden) return
    const rect = this.element.getBoundingClientRect()
    const place = floatingPlace(this.prefs.x, this.prefs.y, rect.width, rect.height, innerWidth, innerHeight)
    this.element.style.left = `${place.left}px`
    this.element.style.top = `${place.top}px`
  }
}
