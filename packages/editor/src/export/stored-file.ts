import type * as Y from "yjs"
import { InkDoc } from "../ink/ink-doc"
import { PageList } from "../pages/page-list"
import { inkDbName, openStoredDoc } from "../storage/yjs-stores"
import { openPdf, type OpenPdf } from "../viewer/pdf-document"
import { ExportError, NotOnDeviceError } from "./build-pdf"
import type { ExportParts, LoadBytes } from "./export-job"

// The parts of a file that is not open, read from the documents on this
// device. WHY: the file list exports a PDF, and Keep ink copies rewrites the
// copy of a PDF that another device changed. Neither needs the PDF view.

export interface StoredFile {
  id: string
  sha256: string
}

export interface StoredParts extends ExportParts {
  doc: Y.Doc
}

// Runs `use` with the parts, then closes everything.
export async function withStoredFile<T>(file: StoredFile, loadBytes: LoadBytes, use: (parts: StoredParts) => Promise<T>): Promise<T> {
  const bytes = await loadBytes(file.sha256)
  if (!bytes) throw new NotOnDeviceError()
  let pdf: OpenPdf
  try {
    pdf = await openPdf(bytes)
  } catch {
    throw new ExportError("x-pdf cannot read this PDF to export it.")
  }
  const store = await openStoredDoc(inkDbName(file.id)).catch(async (error: unknown) => {
    await pdf.destroy()
    throw error
  })
  const ink = new InkDoc(store.doc, pdf.pageCount)
  try {
    const pageList = new PageList(ink, pdf.sizes, file.sha256)
    return await use({ ownSha256: file.sha256, doc: store.doc, ink, pageList, outline: () => pdf.outline() })
  } finally {
    ink.destroy()
    await store.close()
    await pdf.destroy()
  }
}
