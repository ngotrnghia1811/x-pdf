import type { XPdfHost } from "../host/host-api"
import { askOk } from "../list/ask-dialog"

// Where a Screenshot of the lasso goes (the note of Q-A 14.4: "Also add
// option to take screenshot"). This file is the only place that knows the
// delivery. The user confirms the delivery after unit 2.2, so a change must
// stay cheap.
// - The Mac app: the picture goes to the clipboard.
// - An iPad: the share sheet (Copy, Save Image, Save to Files).
// - A browser with no share sheet: the clipboard, else a download.

export type PictureDelivery = { kind: "copied" } | { kind: "shared" } | { kind: "download"; fileName: string } | { kind: "cancelled" }

export interface DeliverPictureInput {
  // WHY a promise: Safari allows a clipboard write only soon after a tap. A
  // ClipboardItem can take the promise, so the write starts at the tap and
  // ends when the picture is ready.
  picture: Promise<Blob>
  fileName: string
  host: XPdfHost | null
}

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : ""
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

async function share(file: File): Promise<PictureDelivery | null> {
  if (navigator.maxTouchPoints === 0 || typeof navigator.canShare !== "function" || typeof navigator.share !== "function" || !navigator.canShare({ files: [file] })) return null
  try {
    await navigator.share({ files: [file], title: file.name })
    return { kind: "shared" }
  } catch (error) {
    if (errorName(error) === "AbortError") return { kind: "cancelled" }
    if (errorName(error) !== "NotAllowedError") return null
  }
  // WHY a second step: Safari allows the share sheet only soon after a tap.
  // The render of the picture can pass that time. A tap on this button starts it again.
  if (!(await askOk(`"${file.name}" is ready.`, "Share"))) return { kind: "cancelled" }
  try {
    await navigator.share({ files: [file], title: file.name })
    return { kind: "shared" }
  } catch (error) {
    return errorName(error) === "AbortError" ? { kind: "cancelled" } : null
  }
}

export async function deliverPicture(input: DeliverPictureInput): Promise<PictureDelivery> {
  const { host, fileName } = input
  // Start the clipboard write first, at the tap. It takes the promise.
  let clipboard: Promise<void> | null = null
  if (!host && navigator.maxTouchPoints === 0 && navigator.clipboard && typeof ClipboardItem !== "undefined") {
    clipboard = navigator.clipboard.write([new ClipboardItem({ "image/png": input.picture })])
    clipboard.catch(() => undefined)
  }
  const blob = await input.picture
  if (host) {
    await host.copyImage(new Uint8Array(await blob.arrayBuffer()))
    return { kind: "copied" }
  }
  const file = new File([blob], fileName, { type: "image/png" })
  const shared = await share(file)
  if (shared) return shared
  try {
    if (clipboard) await clipboard
    else if (navigator.clipboard && typeof ClipboardItem !== "undefined") await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })])
    else throw new Error("no clipboard")
    return { kind: "copied" }
  } catch {
    download(file)
    return { kind: "download", fileName }
  }
}
