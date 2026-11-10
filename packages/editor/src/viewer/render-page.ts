import { entryShownSize, type PageEntry } from "../pages/page-model"
import type { PdfPool } from "./pdf-pool"
import { drawTemplate } from "./template-art"

// Draws one page of the page list into a canvas: a PDF page, a joined page, or
// a blank, lined or grid page. The main view and the pictures of the side
// panel both call it.

export type RenderResult = "done" | "cancelled" | "missing"

// The canvas size in pixels for a page at the given scale.
export function canvasPixels(entry: PageEntry, pixelsPerUnit: number): { width: number; height: number } {
  const size = entryShownSize(entry)
  return { width: Math.max(1, Math.floor(size.width * pixelsPerUnit)), height: Math.max(1, Math.floor(size.height * pixelsPerUnit)) }
}

// `slot` names the user of the canvas. Two renders with the same slot and page
// cancel each other. "missing" means that the PDF bytes are not here yet.
//
// `origin` draws an area: the top left corner in page units of the page as
// shown. The canvas then holds that area only.
export async function renderPageEntry(pool: PdfPool, entry: PageEntry, canvas: HTMLCanvasElement, pixelsPerUnit: number, slot: string, origin?: { x: number; y: number }, signal?: AbortSignal): Promise<RenderResult> {
  if (signal?.aborted) return "cancelled"
  if (entry.source.kind === "template") {
    drawTemplate(canvas, entry.source.template, entry.width, entry.height, entry.rotation, pixelsPerUnit, origin)
    return "done"
  }
  const found = await pool.findOrOpen(entry.source)
  if (!found) return "missing"
  if (signal?.aborted) return "cancelled"
  const done = await found.pdf.renderPage(found.index, canvas, pixelsPerUnit, { rotation: entry.rotation, slot, ...(origin ? { origin } : {}), ...(signal ? { signal } : {}) })
  return done ? "done" : "cancelled"
}
