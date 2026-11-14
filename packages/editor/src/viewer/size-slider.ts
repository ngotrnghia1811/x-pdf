import { sizeText, snapSize, type SizeRange } from "../app/sizes"

// The size slider of the toolbar (Q-A 7.4 line 1).
//
// WHY our own slider and not <input type="range">: in iPad Safari a range
// input moves only when the finger starts on its knob. This slider takes a
// tap or a drag anywhere on its track, from a finger, the stylus or a mouse.
// It has touch-action none, so a drag on it never scrolls, and it is outside
// the page, so a contact on it never draws.
//
// WHY no dot under the slider: the user does not need it (Q-A 18.6, Q-A 19.2
// line 3). The number stays.

export class SizeSlider {
  readonly element: HTMLElement
  private readonly track: HTMLElement
  private readonly knob: HTMLElement
  private readonly label: HTMLElement
  private readonly minus: HTMLButtonElement
  private readonly plus: HTMLButtonElement
  private range: SizeRange = { min: 0, max: 1, step: 1, default: 0 }
  private value = 0
  private dragPointer: number | null = null

  constructor(private readonly onChange: (value: number) => void) {
    const root = document.createElement("div")
    root.className = "size-control"
    const stepButton = (text: string, delta: number): HTMLButtonElement => {
      const button = document.createElement("button")
      button.type = "button"
      button.className = "bar-button size-step"
      button.textContent = text
      button.dataset["action"] = delta < 0 ? "size-minus" : "size-plus"
      button.setAttribute("aria-label", delta < 0 ? "Decrease size" : "Increase size")
      button.title = delta < 0 ? "Decrease size" : "Increase size"
      button.addEventListener("click", () => this.set(this.value + delta * this.range.step))
      return button
    }
    this.minus = stepButton("−", -1)
    this.plus = stepButton("+", 1)
    const slider = document.createElement("div")
    slider.className = "size-slider"
    slider.tabIndex = 0
    slider.setAttribute("role", "slider")
    slider.setAttribute("aria-label", "Size")
    slider.dataset["action"] = "size"
    this.track = document.createElement("div")
    this.track.className = "size-track"
    this.knob = document.createElement("div")
    this.knob.className = "size-knob"
    this.track.append(this.knob)
    slider.append(this.track)
    const preview = document.createElement("span")
    preview.className = "size-preview"
    this.label = document.createElement("span")
    this.label.className = "size-value"
    preview.append(this.label)
    root.append(this.minus, slider, preview, this.plus)
    this.element = root

    slider.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "mouse" && e.button !== 0) return
      e.preventDefault()
      this.dragPointer = e.pointerId
      try {
        slider.setPointerCapture(e.pointerId)
      } catch {
        // A synthetic event has no real pointer to capture.
      }
      this.setFromX(e.clientX)
    })
    slider.addEventListener("pointermove", (e) => {
      if (e.pointerId === this.dragPointer) this.setFromX(e.clientX)
    })
    const end = (e: PointerEvent): void => {
      if (e.pointerId !== this.dragPointer) return
      this.dragPointer = null
      // WHY: the slider must not keep the focus or the pointer. The next
      // stylus contact on the page then starts from a clean state (Q-A 6.2).
      if (slider.hasPointerCapture(e.pointerId)) slider.releasePointerCapture(e.pointerId)
      slider.blur()
    }
    slider.addEventListener("pointerup", end)
    slider.addEventListener("pointercancel", end)
    slider.addEventListener("keydown", (e) => {
      const delta = e.key === "ArrowRight" || e.key === "ArrowUp" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowDown" ? -1 : 0
      if (delta === 0) return
      e.preventDefault()
      this.set(this.value + delta * this.range.step)
    })
  }

  // Shows the range and the size of the current tool.
  show(range: SizeRange, value: number): void {
    this.range = range
    this.value = value
    const slider = this.track.parentElement as HTMLElement
    slider.setAttribute("aria-valuemin", String(range.min))
    slider.setAttribute("aria-valuemax", String(range.max))
    this.paint()
  }

  private setFromX(clientX: number): void {
    const box = this.track.getBoundingClientRect()
    const f = box.width > 0 ? Math.min(1, Math.max(0, (clientX - box.left) / box.width)) : 0
    this.set(this.range.min + f * (this.range.max - this.range.min))
  }

  private set(raw: number): void {
    const value = snapSize(this.range, raw)
    if (value === this.value) return
    this.value = value
    this.paint()
    this.onChange(value)
  }

  private paint(): void {
    const { min, max } = this.range
    const f = max > min ? (this.value - min) / (max - min) : 0
    this.knob.style.left = `${f * 100}%`
    const slider = this.track.parentElement as HTMLElement
    slider.setAttribute("aria-valuenow", String(this.value))
    slider.dataset["value"] = String(this.value)
    this.label.textContent = sizeText(this.value, this.range.step < 1)
    this.minus.disabled = this.value <= min
    this.plus.disabled = this.value >= max
  }
}
