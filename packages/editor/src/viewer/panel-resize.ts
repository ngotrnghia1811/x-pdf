import { clampPanelWidth, type PanelSide } from "../app/panel-width"
import { loadPanelWidth, savePanelWidth } from "../app/prefs"

export interface PanelResizeHost {
  body: HTMLElement
  panel: HTMLElement
  side: PanelSide
  begin(): void
  end(): void
}

// WHY an edge beside the panel: its 44 px target must not cover panel controls.
export class PanelResize {
  readonly edge = document.createElement("div")
  private saved: number | null
  private pointer: { id: number; x: number; width: number; moved: boolean } | null = null
  private lastTap: { time: number; x: number } | null = null
  private readonly onWindowResize = (): void => { this.paint() }

  constructor(private readonly host: PanelResizeHost) {
    this.saved = loadPanelWidth(host.side)
    this.edge.className = "panel-edge"
    this.edge.dataset["side"] = host.side
    this.edge.tabIndex = 0
    this.edge.setAttribute("role", "separator")
    this.edge.setAttribute("aria-orientation", "vertical")
    this.edge.setAttribute("aria-label", `Resize ${host.side} panel`)
    this.edge.title = "Drag to resize. Double-tap to reset."
    host.body.append(this.edge)
    this.edge.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 || this.pointer) return
      event.preventDefault()
      event.stopPropagation()
      this.pointer = { id: event.pointerId, x: event.clientX, width: host.panel.getBoundingClientRect().width, moved: false }
      host.begin()
      host.body.classList.add("resizing-panel")
      try { this.edge.setPointerCapture(event.pointerId) } catch { /* WHY: synthetic events have no real pointer. */ }
    })
    this.edge.addEventListener("pointermove", (event) => {
      const press = this.pointer
      if (!press || press.id !== event.pointerId) return
      event.preventDefault()
      const delta = (event.clientX - press.x) * (host.side === "left" ? 1 : -1)
      if (Math.abs(delta) > 3) press.moved = true
      if (!press.moved) return
      this.paint(press.width + delta)
    })
    const finish = (event: PointerEvent, cancel: boolean): void => {
      const press = this.pointer
      if (!press || press.id !== event.pointerId) return
      this.pointer = null
      if (cancel) this.paint()
      else if (press.moved) {
        this.saved = host.panel.getBoundingClientRect().width
        savePanelWidth(host.side, this.saved)
        this.lastTap = null
      } else {
        const now = performance.now()
        if (this.lastTap && now - this.lastTap.time < 350 && Math.abs(event.clientX - this.lastTap.x) < 24) this.reset()
        else this.lastTap = { time: now, x: event.clientX }
      }
      host.body.classList.remove("resizing-panel")
      host.end()
    }
    this.edge.addEventListener("pointerup", (event) => finish(event, false))
    this.edge.addEventListener("pointercancel", (event) => finish(event, true))
    this.edge.addEventListener("lostpointercapture", (event) => finish(event, true))
    this.edge.addEventListener("dblclick", () => this.reset())
    this.edge.addEventListener("keydown", (event) => {
      if (event.key === "Home") this.reset()
      else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault()
        this.saved = this.paint(host.panel.getBoundingClientRect().width + (event.key === "ArrowRight" ? 16 : -16) * (host.side === "left" ? 1 : -1))
        savePanelWidth(host.side, this.saved)
      }
    })
    window.addEventListener("resize", this.onWindowResize)
    this.paint()
  }

  private paint(value: number | null = this.saved): number {
    const root = Number.parseFloat(getComputedStyle(document.documentElement).fontSize)
    const fallback = (this.host.side === "left" && innerWidth >= 900 ? 13.5 : 16) * root
    const width = clampPanelWidth(value, innerWidth, fallback)
    this.host.panel.style.width = `${width}px`
    this.edge.style[this.host.side] = `${width}px`
    this.edge.setAttribute("aria-valuemin", "200")
    this.edge.setAttribute("aria-valuemax", String(innerWidth / 2))
    this.edge.setAttribute("aria-valuenow", String(Math.round(width)))
    return width
  }

  private reset(): void {
    this.saved = null
    savePanelWidth(this.host.side, null)
    this.lastTap = null
    this.paint()
  }

  setOpen(open: boolean): void { this.edge.hidden = !open }

  destroy(): void {
    window.removeEventListener("resize", this.onWindowResize)
    if (this.pointer) this.host.end()
    this.edge.remove()
  }
}
