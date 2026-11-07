import type { XPdfHost } from "../host/host-api"
import { ExportError } from "./build-pdf"
import { deliverExport, type Delivery } from "./deliver"
import { exportPdfBytes, type ExportParts, type LoadBytes } from "./export-job"
import { withStoredFile } from "./stored-file"

// The Export button and the "Export" item of a file row (Q-A 12.5 lines 1 to 4).
// One export runs at a time. It never throws: it answers with a text for the
// user, so the caller shows one plain line.

export interface ExporterDeps {
  host: XPdfHost | null
  loadBytes: LoadBytes
  // The file entry, or null when it is not in the library.
  file(fileId: string): { id: string; name: string; sha256: string } | null
  // The path of the PDF in the PDF folder (Mac), or null.
  pdfPath(fileId: string): string | null
}

export interface ExportOutcome {
  ok: boolean
  // A line for the user. Empty when the share sheet showed the result.
  text: string
}

function describe(delivery: Delivery): string {
  switch (delivery.kind) {
    case "folder":
      return `Saved "${delivery.copy.slice(delivery.copy.lastIndexOf("/") + 1)}" in the PDF folder.`
    case "download":
      return `Exported "${delivery.fileName}".`
    case "shared":
    case "cancelled":
      return ""
  }
}

function failure(error: unknown, name: string): string {
  if (error instanceof ExportError) return error.message
  const reason = error instanceof Error ? error.message : String(error)
  return `x-pdf could not export "${name}": ${reason}`
}

export class Exporter {
  private running = false
  private readonly listeners = new Set<() => void>()

  constructor(private readonly deps: ExporterDeps) {}

  get busy(): boolean {
    return this.running
  }

  onBusy(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private setBusy(busy: boolean): void {
    this.running = busy
    for (const listener of this.listeners) listener()
  }

  // `live` holds the parts of the open file. Without it the export reads the
  // documents that this device stores.
  async run(fileId: string, live?: ExportParts): Promise<ExportOutcome> {
    if (this.running) return { ok: false, text: "An export is running. Wait until it ends." }
    const file = this.deps.file(fileId)
    if (!file) return { ok: false, text: "This PDF is not in the library." }
    this.setBusy(true)
    try {
      const bytes = live ? await exportPdfBytes(live, this.deps.loadBytes) : await withStoredFile(file, this.deps.loadBytes, (parts) => exportPdfBytes(parts, this.deps.loadBytes))
      const delivery = await deliverExport({ bytes, name: file.name, host: this.deps.host, pdfPath: this.deps.pdfPath(fileId) })
      return { ok: true, text: describe(delivery) }
    } catch (error) {
      return { ok: false, text: failure(error, file.name) }
    } finally {
      this.setBusy(false)
    }
  }
}
