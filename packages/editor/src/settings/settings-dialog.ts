// The Settings window behind the cog button (Q-A 6.3, Q-A 7.4): the list of
// sections on the left, the open section on the right, like x-editor.
//
// WHY a list of sections: unit 1.4 adds Display, Storage, About and a search
// box. A new section is one more entry in the list.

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

export class SettingsDialog {
  private dialog: HTMLDialogElement | null = null
  private stop: (() => void) | null = null

  constructor(private readonly sections: () => SettingsSection[]) {}

  get isOpen(): boolean {
    return this.dialog !== null
  }

  open(sectionId?: string): void {
    if (this.dialog) return this.show(sectionId ?? "")
    const dialog = el("dialog", "settings-dialog")
    dialog.setAttribute("aria-label", "Settings")
    const head = el("header", "settings-head")
    const title = el("h2", "settings-title", "Settings")
    const close = el("button", "bar-button", "Close")
    close.type = "button"
    close.dataset["action"] = "close-settings"
    close.addEventListener("click", () => this.close())
    head.append(title, close)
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
    this.show(sectionId ?? "")
  }

  close(): void {
    this.dialog?.close()
  }

  private cleanUp(): void {
    this.stop?.()
    this.stop = null
    this.dialog?.remove()
    this.dialog = null
  }

  private show(sectionId: string): void {
    const dialog = this.dialog
    if (!dialog) return
    const sections = this.sections()
    const section = sections.find((item) => item.id === sectionId) ?? sections[0]
    if (!section) return
    const nav = dialog.querySelector(".settings-nav") as HTMLElement
    const pane = dialog.querySelector(".settings-pane") as HTMLElement
    nav.replaceChildren(
      ...sections.map((item) => {
        const button = el("button", `settings-tab${item.id === section.id ? " selected" : ""}`, item.title)
        button.type = "button"
        button.dataset["section"] = item.id
        button.addEventListener("click", () => this.show(item.id))
        return button
      }),
    )
    this.stop?.()
    const body = el("div", "settings-body")
    body.dataset["section"] = section.id
    pane.replaceChildren(el("h3", "settings-heading", section.title), body)
    this.stop = section.render(body)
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
