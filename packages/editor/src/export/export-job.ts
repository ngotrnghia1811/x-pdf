import type { InkDoc } from "../ink/ink-doc"
import { mapOutline, type ContentsNode, type OutlineItem } from "../pages/outline-map"
import type { PageEntry } from "../pages/page-model"
import type { PageList } from "../pages/page-list"
import { buildExportPdf } from "./build-pdf"
import { planExport } from "./export-plan"
import { loadNoteFontBytes } from "./font-bytes"

// One export of a file: the parts that a PDF export reads, and the call that
// joins the plan and the writer. The parts come from the open file or from the
// stored documents of a file that is not open (export/stored-file.ts).

export interface ExportParts {
  // The SHA-256 of the PDF of the file itself.
  ownSha256: string
  ink: InkDoc
  pageList: PageList
  // The table of contents of the own PDF.
  outline(): Promise<readonly OutlineItem[]>
}

export type LoadBytes = (sha256: string) => Promise<Uint8Array | null>

// WHY a catch: a PDF that has a broken outline must still export.
async function readOutline(parts: ExportParts, entries: readonly PageEntry[]): Promise<ContentsNode[]> {
  try {
    return mapOutline(await parts.outline(), entries)
  } catch {
    return []
  }
}

export async function exportPdfBytes(parts: ExportParts, loadBytes: LoadBytes): Promise<Uint8Array> {
  const entries = parts.pageList.entries()
  const pages = planExport(entries, parts.ownSha256, (key) => parts.ink.strokes(key), (key) => parts.ink.items.list(key))
  const outline = await readOutline(parts, entries)
  return buildExportPdf(pages, parts.ownSha256, { loadBytes, outline, loadFont: loadNoteFontBytes })
}
