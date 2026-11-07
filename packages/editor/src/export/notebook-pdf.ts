import { PDFDocument } from "@cantoo/pdf-lib"
import type { TemplateKind } from "../pages/page-model"
import { templateContent } from "./ink-content"
import { addContent } from "./pdf-content"

// A new notebook: a real PDF of one A4 page (Q-A 12.5 line 6). A lined or grid
// notebook has its lines in the page, as vector lines, with the look of the
// template pages (viewer/template-art.ts).
//
// WHY a real PDF: it syncs, it is a file in the folder of a Mac, and every
// page tool works on it like on any other PDF.

// A4 in PDF points: 210 x 297 mm.
export const A4_WIDTH = 595.28
export const A4_HEIGHT = 841.89

export async function makeNotebookPdf(kind: TemplateKind): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  const page = doc.addPage([A4_WIDTH, A4_HEIGHT])
  const lines = templateContent(kind, A4_WIDTH, A4_HEIGHT)
  if (lines !== "") addContent(page, lines)
  return doc.save()
}
