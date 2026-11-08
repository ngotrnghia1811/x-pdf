import { PDFArray, PDFDocument, PDFHexString, PDFName, PDFPage } from "@cantoo/pdf-lib"
import type { PageItem } from "../ink/page-items"
import { NOTE_UNITS } from "../ink/page-items"

// A Text annotation stays a real note in Preview and Acrobat. Its Contents
// use a Unicode PDF string. No font file is needed for the comment's text.
export function addComments(out: PDFDocument, page: PDFPage, items: readonly PageItem[], matrix: readonly number[]): void {
  const [a, b, c, d, e, f] = matrix as [number, number, number, number, number, number]
  for (const item of items) {
    if (item.kind !== "note") continue
    const points = [[item.x, item.y], [item.x + NOTE_UNITS, item.y], [item.x, item.y + NOTE_UNITS], [item.x + NOTE_UNITS, item.y + NOTE_UNITS]]
    const xs = points.map(([x, y]) => a * x! + c * y! + e)
    const ys = points.map(([x, y]) => b * x! + d * y! + f)
    const annot = out.context.obj({
      Type: "Annot", Subtype: "Text", Name: "Comment", P: page.ref,
      Rect: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)],
      Contents: PDFHexString.fromText(item.text), NM: PDFHexString.fromText(item.id),
      C: [1, 0.82, 0.2], Open: false, F: 4,
    })
    let annots = page.node.lookupMaybe(PDFName.of("Annots"), PDFArray)
    if (!annots) { annots = out.context.obj([]); page.node.set(PDFName.of("Annots"), annots) }
    annots.push(out.context.register(annot))
  }
}
