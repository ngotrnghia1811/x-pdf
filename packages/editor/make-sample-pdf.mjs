// Makes a sample PDF with 4 A4 pages for the browser check of the editor.
//
//   node packages/editor/make-sample-pdf.mjs <output file>
//
// WHY generated, not committed: the check must not depend on a file from the
// web or on a file of the user, and git keeps no binary file for it.

import { writeFile } from "node:fs/promises"
import path from "node:path"
import { PDFDocument, StandardFonts, rgb } from "@cantoo/pdf-lib"

const target = process.argv[2]
if (!target) {
  console.error("Usage: node make-sample-pdf.mjs <output file>")
  process.exit(1)
}

const A4 = [595.28, 841.89]
const doc = await PDFDocument.create()
doc.setTitle("x-pdf editor sample")
const font = await doc.embedFont(StandardFonts.Helvetica)
const bold = await doc.embedFont(StandardFonts.HelveticaBold)

for (let n = 1; n <= 4; n++) {
  const page = doc.addPage(A4)
  page.drawText(`Sample page ${n}`, { x: 56, y: 770, size: 28, font: bold, color: rgb(0.1, 0.1, 0.1) })
  page.drawText("Write on this page with the pen and the highlighter.", { x: 56, y: 740, size: 13, font, color: rgb(0.25, 0.25, 0.25) })
  for (let y = 700; y > 70; y -= 28) {
    page.drawLine({ start: { x: 56, y }, end: { x: 540, y }, thickness: 0.6, color: rgb(0.55, 0.55, 0.65) })
  }
}

const bytes = await doc.save({ useObjectStreams: false })
await writeFile(path.resolve(target), bytes)
console.log(`Wrote ${path.resolve(target)} (${bytes.length} bytes)`)
