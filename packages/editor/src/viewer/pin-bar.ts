import { colorName } from "../app/presets"
import { LONG_PRESS_MS } from "../list/list-drag"

// The pinned colors of the toolbar (Q-A 13.4 line 4). A tap uses a color. A
// long press (finger or stylus) or a right-click removes it, with no question.
//
// WHY one set of listeners on the container: the pins are drawn again at each
// change, and a listener on each button would be lost then.

export interface PinBarHost {
  pins(): string[]
  current(): string
  choose(color: string): void
  remove(color: string): void
}

export class PinBar {
  // WHY display: contents (style.css): the pins flow in the row of the bar.
  readonly element: HTMLElement
  private timer = 0
  // True from the moment a long press removed a pin to the end of its click.
  private held = false

  constructor(private readonly host: PinBarHost) {
    const element = document.createElement("div")
    element.className = "pins"
    this.element = element
    const pinOf = (event: Event): HTMLElement | null => (event.target as Element).closest<HTMLElement>(".pin")

    element.addEventListener("pointerdown", (event) => {
      this.held = false
      const pin = pinOf(event)
      if (!pin || event.button !== 0) return
      const color = pin.dataset["color"] as string
      window.clearTimeout(this.timer)
      this.timer = window.setTimeout(() => {
        this.held = true
        host.remove(color)
      }, LONG_PRESS_MS)
    })
    const stop = (): void => window.clearTimeout(this.timer)
    element.addEventListener("pointerup", () => {
      stop()
      // WHY a timeout: the click of the same press comes right after the
      // pointer up. It must still see the flag.
      window.setTimeout(() => (this.held = false), 0)
    })
    element.addEventListener("pointercancel", stop)
    element.addEventListener("pointerleave", stop)
    element.addEventListener("contextmenu", (event) => {
      const pin = pinOf(event)
      if (!pin) return
      event.preventDefault()
      host.remove(pin.dataset["color"] as string)
    })
    element.addEventListener("click", (event) => {
      const pin = pinOf(event)
      if (!pin || this.held) return
      host.choose(pin.dataset["color"] as string)
    })
  }

  render(): void {
    const current = this.host.current()
    this.element.replaceChildren(
      ...this.host.pins().map((color) => {
        const pin = document.createElement("button")
        pin.type = "button"
        pin.className = "bar-button pin"
        pin.dataset["color"] = color
        pin.dataset["action"] = "pin"
        pin.style.setProperty("--swatch", color)
        pin.title = `${colorName(color)}. Hold to remove.`
        pin.setAttribute("aria-label", `Pinned color ${colorName(color)}`)
        pin.setAttribute("aria-pressed", String(color === current))
        return pin
      }),
    )
  }
}
