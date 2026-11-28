import type { ExportOutcome } from "../export/exporter"

// The Export section of the tool panel (Q-A 12.5 line 1): one button that
// writes a new PDF of the whole file, with the page list and the ink drawn in.
// Lock does not block it, because Export changes nothing in the file.

export interface ExportSectionHost {
  run(): Promise<ExportOutcome>
  readonly busy: boolean
  onBusy(listener: () => void): () => void
  // True when Export writes the "(ink).png" copy of a figure (unit 4.14) and not a PDF.
  readonly figure?: boolean
}

export class ExportSection {
  readonly element: HTMLElement
  private readonly button: HTMLButtonElement
  private readonly note: HTMLElement
  private readonly stop: () => void

  constructor(private readonly host: ExportSectionHost) {
    this.element = document.createElement("div")
    this.element.className = "export"
    const hint = document.createElement("p")
    hint.className = "export-hint"
    hint.textContent = host.figure === true ? 'Writes the "(ink).png" copy in the figure folder now. The original stays as it is.' : "Writes a new PDF with your pages and ink. The original stays as it is."
    this.button = document.createElement("button")
    this.button.type = "button"
    this.button.className = "bar-button primary export-button"
    this.button.dataset["action"] = "export"
    this.button.textContent = host.figure === true ? "Export PNG" : "Export PDF"
    this.note = document.createElement("p")
    this.note.className = "export-note"
    this.note.setAttribute("aria-live", "polite")
    this.element.append(hint, this.button, this.note)
    this.button.addEventListener("click", () => void this.start())
    this.stop = host.onBusy(() => this.paintBusy())
  }

  private paintBusy(): void {
    this.button.disabled = this.host.busy
  }

  private show(state: "busy" | "ok" | "error" | "", text: string): void {
    this.note.dataset["state"] = state
    this.note.textContent = text
    if (state === "error") this.note.setAttribute("role", "alert")
    else this.note.removeAttribute("role")
  }

  async start(): Promise<void> {
    if (this.host.busy) return
    this.show("busy", "Exporting...")
    const outcome = await this.host.run()
    this.show(outcome.text === "" ? "" : outcome.ok ? "ok" : "error", outcome.text)
  }

  destroy(): void {
    this.stop()
  }
}
