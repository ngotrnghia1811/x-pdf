import { MAX_PINS, cleanColor, type PinResult } from "../app/pins"
import { COLOR_GRID } from "../app/presets"

// The color picker (Q-A 13.4 line 4): a popover with a grid of colors, the
// system color input for any other color, and a Pin button.
//
// WHY it stays open after a pick: the user can pick a color and pin it. A
// tap outside, Esc or a second tap on the color button closes it. The tap
// outside still reaches the page, so the next stroke starts at once.

export interface ColorPickerHost {
  // The current color of the current tool.
  color(): string
  pick(color: string): void
  // What a tap on Pin would do now: "added" (it pins the color), "pinned"
  // (the color is a pin already) or "full" (12 pins).
  pinState(): PinResult
  pin(): void
}

const FULL_NOTE = `${MAX_PINS} pins at most. Remove one first.`

export class ColorPicker {
  private box: HTMLElement | null = null
  private paint: (() => void) | null = null
  private stopOutside: (() => void) | null = null

  constructor(private readonly host: ColorPickerHost) {}

  get isOpen(): boolean {
    return this.box !== null
  }

  // Shows the current color and the Pin button again, for example after a
  // pin changed on another device.
  refresh(): void {
    this.paint?.()
  }

  close(): void {
    this.stopOutside?.()
    this.stopOutside = null
    this.box?.remove()
    this.box = null
    this.paint = null
  }

  open(anchor: HTMLElement): void {
    this.close()
    const box = document.createElement("div")
    box.className = "color-picker"
    box.setAttribute("role", "dialog")
    box.setAttribute("aria-label", "Pick a color")

    const grid = document.createElement("div")
    grid.className = "color-grid"
    const cells = COLOR_GRID.map((swatch) => {
      const cell = document.createElement("button")
      cell.type = "button"
      cell.className = "color-cell"
      cell.dataset["color"] = swatch.color
      cell.title = swatch.name
      cell.setAttribute("aria-label", swatch.name)
      cell.style.setProperty("--swatch", swatch.color)
      cell.addEventListener("click", () => {
        this.host.pick(swatch.color)
        this.paint?.()
      })
      grid.append(cell)
      return cell
    })

    const custom = document.createElement("label")
    custom.className = "color-custom"
    const customText = document.createElement("span")
    customText.textContent = "Any color"
    const input = document.createElement("input")
    input.type = "color"
    input.className = "color-input"
    input.setAttribute("aria-label", "Any color")
    // WHY the input event: the wheel of the Mac and the iPad sends it while
    // the user moves in the wheel, so the stroke color follows.
    input.addEventListener("input", () => {
      const color = cleanColor(input.value)
      if (color === null) return
      this.host.pick(color)
      this.paint?.()
    })
    custom.append(customText, input)

    const pin = document.createElement("button")
    pin.type = "button"
    pin.className = "bar-button color-pin"
    pin.dataset["action"] = "pin-color"
    pin.addEventListener("click", () => {
      this.host.pin()
      this.paint?.()
    })

    const note = document.createElement("p")
    note.className = "color-note"
    note.setAttribute("aria-live", "polite")

    const row = document.createElement("div")
    row.className = "color-actions"
    row.append(custom, pin)
    box.append(grid, row, note)

    this.paint = () => {
      const color = this.host.color()
      for (const cell of cells) cell.setAttribute("aria-pressed", String(cell.dataset["color"] === color))
      if (input.value !== color) input.value = color
      const state = this.host.pinState()
      pin.textContent = state === "pinned" ? "Pinned" : "Pin"
      pin.disabled = state !== "added"
      note.textContent = state === "full" ? FULL_NOTE : ""
    }
    this.paint()

    document.body.append(box)
    this.box = box
    const rect = anchor.getBoundingClientRect()
    const width = box.offsetWidth
    const height = box.offsetHeight
    box.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - width - 8))}px`
    box.style.top = `${rect.bottom + height + 8 > window.innerHeight ? Math.max(8, rect.top - height - 4) : rect.bottom + 4}px`

    const outside = (event: Event): void => {
      const target = event.target as Node
      // The color button toggles the picker itself.
      if (!box.contains(target) && !anchor.contains(target)) this.close()
    }
    const key = (event: KeyboardEvent): void => {
      if (event.key !== "Escape") return
      event.stopPropagation()
      this.close()
    }
    // WHY a delay: the tap that opened the picker must not close it.
    const timer = window.setTimeout(() => document.addEventListener("pointerdown", outside, true), 0)
    document.addEventListener("keydown", key, true)
    this.stopOutside = () => {
      window.clearTimeout(timer)
      document.removeEventListener("pointerdown", outside, true)
      document.removeEventListener("keydown", key, true)
    }
  }
}
