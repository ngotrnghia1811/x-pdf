import type { XPdfHost } from "../host/host-api"
import type { MenuItem } from "./popup-menu"

export function canImportMarkdown(bridge: Partial<XPdfHost> | null | undefined): boolean {
  return typeof bridge?.importMarkdown === "function"
}

export function markdownMenuItems(run: (() => void) | undefined): MenuItem[] {
  return run ? [{ label: "Import Markdown", item: "import-markdown", run }] : []
}
