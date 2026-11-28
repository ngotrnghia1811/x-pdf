import { PDFDocument } from "@cantoo/pdf-lib"
import type { PngSize } from "./figure-path"

// The one-page PDF that stands for a PNG figure (unit 4.14).
//
// WHY a real PDF (Q-A 2:16.3 line 1: one page at the PNG pixel size): the viewer, the ink, the lasso,
// the undo, the sync through the hub, the offline copy, the thumbnail and the Trash then work as for
// every other PDF, with no second kind of document. The page has the pixel size of the picture in
// points, so 1 pixel is 1 unit of the page. The ink counts from the top left in these units. A new
// picture of the same figure gets a new PDF of its own size, and the ink stays at the same pixels,
// with no scale (Q-A 2:16.3 line 4).
//
// WHY no metadata update: the same PNG then gives the same bytes and the same SHA-256, so a scan
// that finds the file again changes nothing.
//
// The ORIGINAL PNG bytes stay on the disk of the Mac. This PDF is only the picture for the screen.
// The "(ink).png" copy starts from the original bytes (figures/figure-copy.ts).

export async function makeFigurePdf(png: Uint8Array, size: PngSize): Promise<Uint8Array> {
  const doc = await PDFDocument.create({ updateMetadata: false })
  const picture = await doc.embedPng(png)
  const page = doc.addPage([size.width, size.height])
  page.drawImage(picture, { x: 0, y: 0, width: size.width, height: size.height })
  return doc.save()
}
