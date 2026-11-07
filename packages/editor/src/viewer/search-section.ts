import { icon } from "../app/icons"
import type { SearchState } from "../search/search-engine"

// The Search section of the tool panel (Q-A 10.4): a field, the count
// "3 of 12", and the arrows for the previous and the next match. There is no
// result list.

const TYPE_DELAY_MS = 150

export interface SearchSectionHost {
  query(text: string): void
  next(): void
  previous(): void
  // Esc in the field.
  close(): void
}

export class SearchSection {
  readonly element: HTMLElement
  private readonly field: HTMLInputElement
  private readonly count: HTMLElement
  private readonly note: HTMLElement
  private readonly previous: HTMLButtonElement
  private readonly nextButton: HTMLButtonElement
  private timer = 0

  constructor(private readonly host: SearchSectionHost) {
    this.element = document.createElement("div")
    this.element.className = "search"
    const row = document.createElement("div")
    row.className = "search-row"
    this.field = document.createElement("input")
    this.field.type = "search"
    this.field.className = "search-field"
    this.field.placeholder = "Search in this PDF"
    this.field.setAttribute("aria-label", "Search in this PDF")
    this.field.autocomplete = "off"
    this.field.spellcheck = false
    this.field.dataset["action"] = "search-field"
    this.previous = this.stepButton("search-previous", "Previous match", "up")
    this.nextButton = this.stepButton("search-next", "Next match", "down")
    row.append(this.field, this.previous, this.nextButton)
    this.count = document.createElement("p")
    this.count.className = "search-count"
    this.count.setAttribute("aria-live", "polite")
    this.note = document.createElement("p")
    this.note.className = "search-note"
    this.element.append(row, this.count, this.note)

    this.field.addEventListener("input", () => {
      window.clearTimeout(this.timer)
      this.timer = window.setTimeout(() => {
        this.timer = 0
        host.query(this.field.value)
      }, TYPE_DELAY_MS)
    })
    this.field.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        // WHY: an Enter right after typing must search with the typed text first.
        if (this.timer) {
          window.clearTimeout(this.timer)
          this.timer = 0
          host.query(this.field.value)
        } else if (event.shiftKey) host.previous()
        else host.next()
        event.preventDefault()
      } else if (event.key === "Escape") {
        event.preventDefault()
        event.stopPropagation()
        host.close()
      }
    })
    this.show({ query: "", total: 0, current: 0, reading: false, noText: false, waiting: false })
  }

  private stepButton(action: string, title: string, name: "up" | "down"): HTMLButtonElement {
    const el = document.createElement("button")
    el.type = "button"
    el.className = "bar-button search-step"
    el.dataset["action"] = action
    el.title = title
    el.setAttribute("aria-label", title)
    el.append(icon(name))
    el.addEventListener("click", () => {
      // WHY: a tap on an arrow keeps the focus in the field, so Enter still works.
      if (name === "up") this.host.previous()
      else this.host.next()
      el.blur()
    })
    return el
  }

  focus(): void {
    this.field.focus()
    this.field.select()
  }

  show(state: SearchState): void {
    const none = state.total === 0
    this.previous.disabled = none
    this.nextButton.disabled = none
    this.count.textContent = state.query === "" ? "" : none ? (state.reading ? "Reading…" : state.noText ? "" : "No match") : `${state.current} of ${state.total}`
    this.count.dataset["total"] = String(state.total)
    this.count.dataset["current"] = String(state.current)
    this.note.textContent = state.noText ? "This PDF has no searchable text." : state.waiting ? "Some pages wait for their PDF to download." : state.reading && !none ? "Reading the other pages…" : ""
  }
}
