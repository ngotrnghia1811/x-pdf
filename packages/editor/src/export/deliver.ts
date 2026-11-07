import type { XPdfHost } from "../host/host-api"
import { askOk } from "../list/ask-dialog"
import { ExportError } from "./build-pdf"
import { inkCopyFileName, inkCopyPath } from "./ink-copy-name"

// Where an export goes (Q-A 12.5 lines 3 and 4).
// - The Mac app: "name (ink).pdf" next to the original, then Finder shows it.
// - An iPad: the share sheet (Save to Files, AirDrop, Mail).
// - A browser with no share sheet, and the checks: a download.

export type Delivery =
  // The path of the copy in the PDF folder.
  | { kind: "folder"; copy: string }
  | { kind: "shared" }
  | { kind: "download"; fileName: string }
  | { kind: "cancelled" }

export interface DeliverInput {
  bytes: Uint8Array
  // The name of the PDF with no ".pdf".
  name: string
  host: XPdfHost | null
  // The path of the PDF in the PDF folder, or null when it has none.
  pdfPath: string | null
}

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : ""
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function download(file: File): void {
  const url = URL.createObjectURL(file)
  const link = document.createElement("a")
  link.href = url
  link.download = file.name
  link.hidden = true
  document.body.append(link)
  link.click()
  link.remove()
  // WHY a late revoke: a browser reads the blob after the click.
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

async function toFolder(host: XPdfHost, input: DeliverInput): Promise<Delivery> {
  // WHY the root when the PDF has no path: a PDF that is not in the folder
  // yet still gets its copy, in the PDF folder.
  const pdfPath = input.pdfPath ?? `${input.name}.pdf`
  // WHY a check here: the folder link skips every "(ink).pdf" file, so a copy
  // of a PDF with such a name could never be told from a copy.
  if (inkCopyPath(pdfPath) === null) throw new ExportError(`The name "${input.name}" ends with "(ink)". Rename the PDF, then export it.`)
  const copy = await host.writeInkCopy(pdfPath, input.bytes)
  try {
    await host.showInFinder(copy)
  } catch (error) {
    throw new ExportError(`x-pdf saved "${copy}", but Finder did not show it: ${errorText(error)}`)
  }
  return { kind: "folder", copy }
}

async function toShareOrDownload(input: DeliverInput): Promise<Delivery> {
  const fileName = inkCopyFileName(input.name)
  const file = new File([input.bytes as Uint8Array<ArrayBuffer>], fileName, { type: "application/pdf" })
  if (typeof navigator.canShare !== "function" || !navigator.canShare({ files: [file] })) {
    download(file)
    return { kind: "download", fileName }
  }
  try {
    await navigator.share({ files: [file], title: fileName })
    return { kind: "shared" }
  } catch (error) {
    if (errorName(error) === "AbortError") return { kind: "cancelled" }
    if (errorName(error) !== "NotAllowedError") throw error
  }
  // WHY a second step: Safari allows the share sheet only soon after a tap.
  // A long export can pass that time. A tap on this button starts it again.
  if (!(await askOk(`"${fileName}" is ready.`, "Share"))) return { kind: "cancelled" }
  try {
    await navigator.share({ files: [file], title: fileName })
    return { kind: "shared" }
  } catch (error) {
    if (errorName(error) === "AbortError") return { kind: "cancelled" }
    download(file)
    return { kind: "download", fileName }
  }
}

export function deliverExport(input: DeliverInput): Promise<Delivery> {
  return input.host ? toFolder(input.host, input) : toShareOrDownload(input)
}
