import type { PageItem } from "../ink/page-items"
import type { StrokeItem } from "../ink/stroke-model"
import type { PageEntry, TemplateKind } from "../pages/page-model"
import type { Rotation } from "../pages/rotation"

// The plan of an export: which pages go into the new PDF, in which order.
// Pure code. It reads the page list of the app and holds no PDF bytes.
//
// WHY a plan apart from the writer: the rules (order, deleted pages,
// rotation, joined pages) must stay testable with no PDF library.

export type ExportSource =
  // Page `n` (from 1) of the PDF with this SHA-256.
  | { kind: "pdf"; sha256: string; n: number }
  // A page that x-pdf draws: blank, lined or grid.
  | { kind: "template"; template: TemplateKind }

export interface ExportPage {
  id: string
  source: ExportSource
  // The size of the unrotated page, in page units.
  width: number
  height: number
  // The turn that the user set. It adds to the /Rotate of the PDF page.
  rotation: Rotation
  strokes: StrokeItem[]
  // The text boxes, text highlights and comments (unit 3.1).
  items: PageItem[]
}

// `entries` are the visible pages in view order: deleted pages are not in the
// list. `ownSha256` is the SHA-256 of the PDF of the file itself.
export function planExport(entries: readonly PageEntry[], ownSha256: string, strokesOf: (inkKey: string) => StrokeItem[], itemsOf: (inkKey: string) => PageItem[] = () => []): ExportPage[] {
  return entries.map((entry) => {
    const source: ExportSource =
      entry.source.kind === "own"
        ? { kind: "pdf", sha256: ownSha256, n: entry.source.n }
        : entry.source.kind === "joined"
          ? { kind: "pdf", sha256: entry.source.sha256, n: entry.source.n }
          : { kind: "template", template: entry.source.template }
    return { id: entry.id, source, width: entry.width, height: entry.height, rotation: entry.rotation, strokes: strokesOf(entry.inkKey), items: itemsOf(entry.inkKey) }
  })
}

// The SHA-256 of every PDF that the plan reads, the own PDF first.
export function planSources(pages: readonly ExportPage[], ownSha256: string): string[] {
  const shas = new Set<string>()
  for (const page of pages) if (page.source.kind === "pdf") shas.add(page.source.sha256)
  return [...shas].sort((a, b) => (a === ownSha256 ? -1 : b === ownSha256 ? 1 : a < b ? -1 : a > b ? 1 : 0))
}

// The page of a source gets a "take" number. The first use of page `n` of a
// PDF is take 0, a second use is take 1, and so on.
// WHY: a PDF library copies a page once for each copy call. A page that the
// user joined twice needs a second call.
export function planTakes(pages: readonly ExportPage[]): number[] {
  const seen = new Map<string, number>()
  return pages.map((page) => {
    if (page.source.kind !== "pdf") return 0
    const key = `${page.source.sha256}:${page.source.n}`
    const take = seen.get(key) ?? 0
    seen.set(key, take + 1)
    return take
  })
}
