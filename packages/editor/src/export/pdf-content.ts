import type { PDFPage } from "@cantoo/pdf-lib"

// Adds a content stream to the end of a page.
// WHY the end: a new stream draws above the page. @cantoo/pdf-lib wraps the
// old streams in "q ... Q" first, so the new stream starts in a clean state.
export function addContent(page: PDFPage, content: string): void {
  const context = page.doc.context
  page.node.addContentStream(context.register(context.flateStream(content)))
}
