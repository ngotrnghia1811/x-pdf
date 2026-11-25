import { icon } from "../app/icons"
import type { SearchMode } from "../app/prefs"
import type { SearchState } from "../search/search-engine"
import type { SearchRow } from "../search/search-rows"
import { SearchResults } from "./search-results"

// The Search section of the tool panel (Q-A 10.4): a field, the count
// "3 of 12", the arrows and a list of matches (Q-A 21.3).
// A switch under the field picks what the search reads: the text
// of the PDF or the notes of the user (Q-A 19.2 line 4).

const TYPE_DELAY_MS = 150

export interface SearchSectionHost {
  select(row: SearchRow): void
  query(text: string): void
  next(): void
  previous(): void
  // Esc in the field.
  close(): void
  // The switch changed.
  mode(mode: SearchMode): void
}

const MODES: readonly { mode: SearchMode; label: string; placeholder: string }[] = [
  { mode: "pdf", label: "PDF text", placeholder: "Search in this PDF" },
  { mode: "notes", label: "My notes", placeholder: "Search in my notes" },
]

export class SearchSection {
  readonly element: HTMLElement
  private readonly field: HTMLInputElement
  private readonly count: HTMLElement
  private readonly note: HTMLElement
  private readonly previous: HTMLButtonElement
  private readonly nextButton: HTMLButtonElement
  private readonly modeButtons = new Map<SearchMode, HTMLButtonElement>()
  private timer = 0
  private readonly results: SearchResults

  constructor(
    private readonly host: SearchSectionHost,
    mode: SearchMode,
  ) {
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
    const modes = document.createElement("div")
    modes.className = "search-modes"
    modes.setAttribute("role", "group")
    modes.setAttribute("aria-label", "Search in")
    for (const entry of MODES) {
      const button = document.createElement("button")
      button.type = "button"
      button.className = "search-mode"
      button.dataset["action"] = "search-mode"
      button.dataset["mode"] = entry.mode
      button.textContent = entry.label
      button.addEventListener("click", () => {
        // WHY a blur: the button must not keep the focus (Q-A 6.2).
        button.blur()
        if (this.shownMode === entry.mode) return
        this.setMode(entry.mode)
        host.mode(entry.mode)
      })
      this.modeButtons.set(entry.mode, button)
      modes.append(button)
    }
    this.count = document.createElement("p")
    this.count.className = "search-count"
    this.count.setAttribute("aria-live", "polite")
    this.note = document.createElement("p")
    this.note.className = "search-note"
    this.results = new SearchResults((row) => host.select(row))
    this.element.append(row, modes, this.count, this.note, this.results.element)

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
    this.setMode(mode)
    this.show({ query: "", total: 0, current: 0, reading: false, noText: false, waiting: false })
  }

  private shownMode: SearchMode = "pdf"

  // Shows the switch and the hint in the field.
  setMode(mode: SearchMode): void {
    this.shownMode = mode
    for (const [key, button] of this.modeButtons) button.setAttribute("aria-pressed", String(key === mode))
    const placeholder = MODES.find((entry) => entry.mode === mode)?.placeholder ?? ""
    this.field.placeholder = placeholder
    this.field.setAttribute("aria-label", placeholder)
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

  // Puts a word in the field with no focus and no search. The caller searches.
  // WHY no focus: the file list opens a PDF at a match (unit 4.13). On an iPad a focus
  // would open the keyboard over the page.
  setQuery(text: string): void {
    window.clearTimeout(this.timer)
    this.timer = 0
    this.field.value = text
  }

  showRows(rows: readonly SearchRow[], current: number): void { this.results.show(rows, current - 1) }

  destroy(): void { window.clearTimeout(this.timer); this.results.destroy() }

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
