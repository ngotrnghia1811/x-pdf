// Makes public/sample.pdf: one A4 page with text lines and ruled lines.
// The pen test page shows this page. Run it with `pnpm make-sample-pdf` in
// this folder. The PDF file is committed, so the build needs no run of it.
//
// WHY generated, not copied: the pen test must not depend on a file from
// the web or on a file of the user.

import { writeFile } from "node:fs/promises"
import { fileURLToPath } from "node:url"
import { PDFDocument, StandardFonts, rgb } from "@cantoo/pdf-lib"

const A4 = [595.28, 841.89]

const doc = await PDFDocument.create()
doc.setTitle("x-pdf pen test sample")
const page = doc.addPage(A4)
const font = await doc.embedFont(StandardFonts.Helvetica)
const bold = await doc.embedFont(StandardFonts.HelveticaBold)

page.drawText("x-pdf pen test", { x: 56, y: 770, size: 26, font: bold, color: rgb(0.1, 0.1, 0.1) })
page.drawText("Write, underline and circle on this page with your stylus.", { x: 56, y: 744, size: 12, font, color: rgb(0.3, 0.3, 0.3) })

const lines = [
  "The quick brown fox jumps over the lazy dog.",
  "Pack my box with five dozen liquor jugs.",
  "How vexingly quick daft zebras jump.",
  "Sphinx of black quartz, judge my vow.",
]
let y = 690
for (const line of lines) {
  page.drawText(line, { x: 56, y, size: 15, font, color: rgb(0.1, 0.1, 0.1) })
  page.drawLine({ start: { x: 56, y: y - 6 }, end: { x: 540, y: y - 6 }, thickness: 0.5, color: rgb(0.75, 0.75, 0.75) })
  y -= 34
}

// Empty ruled lines give room for handwriting.
for (; y > 80; y -= 28) {
  page.drawLine({ start: { x: 56, y }, end: { x: 540, y }, thickness: 0.5, color: rgb(0.8, 0.8, 0.9) })
}

const bytes = await doc.save({ useObjectStreams: false })
const target = fileURLToPath(new URL("./public/sample.pdf", import.meta.url))
await writeFile(target, bytes)
console.log(`Wrote ${target} (${bytes.length} bytes)`)
