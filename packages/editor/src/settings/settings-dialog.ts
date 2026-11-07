import { filterSettings, noMatchText } from "./settings-filter"

// The Settings window behind the cog button (Q-A 6.3, Q-A 7.4): a search box
// at the top, the list of sections on the left, the open section on the
// right, like x-editor.
//
// - No query: one section at a time.
// - A query: every section with a match, one under the other. Rows with no
//   match hide (settings-filter.ts). The list on the left shows only the
//   sections with a match. A tap on one clears the query and opens it.
//
// A row is a direct child of the body of a section. Its words are its text
// and its data-words.

export interface SettingsSection {
  id: string
  title: string
  // Fills the body of the section. Returns a stop function for listeners.
  render(body: HTMLElement): () => void
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

function rowText(row: Element): string {
  return `${row.textContent ?? ""} ${(row as HTMLElement).dataset["words"] ?? ""}`
}

export class SettingsDialog {
  private dialog: HTMLDialogElement | null = null
  private search: HTMLInputElement | null = null
  private stops: (() => void)[] = []
  private sectionId = ""

  constructor(private readonly sections: () => SettingsSection[]) {}

  get isOpen(): boolean {
    return this.dialog !== null
  }

  open(sectionId?: string): void {
    if (this.dialog) return this.show(sectionId ?? this.sectionId)
    const dialog = el("dialog", "settings-dialog")
    dialog.setAttribute("aria-label", "Settings")
    const head = el("header", "settings-head")
    const title = el("h2", "settings-title", "Settings")
    const search = el("input", "settings-search ask-input")
    search.type = "search"
    search.placeholder = "Search Settings"
    search.setAttribute("aria-label", "Search Settings")
    search.autocomplete = "off"
    search.spellcheck = false
    search.dataset["action"] = "settings-search"
    search.addEventListener("input", () => this.show(this.sectionId))
    this.search = search
    const close = el("button", "bar-button", "Close")
    close.type = "button"
    close.dataset["action"] = "close-settings"
    close.addEventListener("click", () => this.close())
    head.append(title, search, close)
    const nav = el("nav", "settings-nav")
    const pane = el("section", "settings-pane")
    const frame = el("div", "settings-frame")
    frame.append(nav, pane)
    dialog.append(head, frame)
    // WHY: Esc closes a modal dialog by itself. The close event cleans up.
    dialog.addEventListener("close", () => this.cleanUp())
    document.body.append(dialog)
    this.dialog = dialog
    dialog.showModal()
    // WHY: the iPad keyboard must not cover the window when it opens.
    search.blur()
    this.show(sectionId ?? "")
  }

  close(): void {
    this.dialog?.close()
  }

  private cleanUp(): void {
    this.stopAll()
    this.dialog?.remove()
    this.dialog = null
    this.search = null
  }

  private stopAll(): void {
    for (const stop of this.stops) stop()
    this.stops = []
  }

  private show(sectionId: string): void {
    const dialog = this.dialog
    if (!dialog) return
    const sections = this.sections()
    const nav = dialog.querySelector(".settings-nav") as HTMLElement
    const pane = dialog.querySelector(".settings-pane") as HTMLElement
    const query = this.search?.value ?? ""
    this.stopAll()
    const blocks = sections.map((section) => {
      const block = el("div", "settings-block")
      block.dataset["section"] = section.id
      const body = el("div", "settings-body")
      body.dataset["section"] = section.id
      block.append(el("h3", "settings-heading", section.title), body)
      this.stops.push(section.render(body))
      return { section, block, body }
    })
    const matches = filterSettings(
      blocks.map(({ section, body }) => ({ title: section.title, rows: [...body.children].map(rowText) })),
      query,
    )
    const searching = query.trim() !== ""
    const current = sections.find((item) => item.id === sectionId) ?? sections[0]
    this.sectionId = current?.id ?? ""
    const shown = blocks.filter((_block, index) => {
      const match = matches[index]
      if (!match) return false
      if (!searching) return blocks[index]?.section.id === this.sectionId
      // WHY hide only: a row that its section hides (for example the hub
      // address while this Mac runs the hub) stays hidden.
      ;[...(blocks[index]?.body.children ?? [])].forEach((row, i) => {
        if (!match.rows[i]) (row as HTMLElement).hidden = true
      })
      return match.shown
    })
    dialog.dataset["searching"] = String(searching)
    nav.replaceChildren(
      ...blocks
        .filter((_block, index) => !searching || matches[index]?.shown)
        .map(({ section }) => {
          const button = el("button", `settings-tab${!searching && section.id === this.sectionId ? " selected" : ""}`, section.title)
          button.type = "button"
          button.dataset["section"] = section.id
          button.addEventListener("click", () => {
            if (this.search) this.search.value = ""
            this.show(section.id)
          })
          return button
        }),
    )
    pane.replaceChildren(...shown.map(({ block }) => block))
    if (shown.length === 0) pane.append(el("p", "settings-empty", noMatchText(query)))
  }
}

// A line with a label and a value, for the sections.
export function settingsLine(label: string, value: HTMLElement | string, name?: string): HTMLElement {
  const line = el("div", "settings-line")
  if (name !== undefined) line.dataset["line"] = name
  const valueEl = typeof value === "string" ? el("span", "settings-value", value) : value
  line.append(el("span", "settings-label", label), valueEl)
  return line
}

export { el as settingsElement }
