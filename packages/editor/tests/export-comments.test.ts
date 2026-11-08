import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName } from "@cantoo/pdf-lib"
import { describe, expect, it } from "vitest"
import { buildExportPdf } from "../src/export/build-pdf"
import type { ExportPage } from "../src/export/export-plan"
import type { PageItem } from "../src/ink/page-items"

describe("real PDF comments", () => {
  for (const rotation of [0, 90, 180, 270] as const) {
    it(`keeps Unicode Contents and an annotation rectangle with page turn ${rotation}`, async () => {
      const note: PageItem = { id: "note-1", kind: "note", t: 1, x: 30, y: 50, w: 0, size: 0, color: "#000000", text: "Xin chào, Nghĩa\nDòng thứ hai", boxes: [] }
      const plan: ExportPage = { id: "p1", source: { kind: "template", template: "blank" }, width: 400, height: 600, rotation, strokes: [], items: [note] }
      const bytes = await buildExportPdf([plan], "own", { loadBytes: async () => null })
      const doc = await PDFDocument.load(bytes)
      const page = doc.getPage(0)
      const annot = page.node.lookup(PDFName.of("Annots"), PDFArray).lookup(0, PDFDict)
      expect(annot.lookup(PDFName.of("Subtype"))).toBe(PDFName.of("Text"))
      expect(annot.lookup(PDFName.of("Contents"), PDFHexString).decodeText()).toBe(note.text)
      expect(annot.lookup(PDFName.of("Rect"), PDFArray).asArray().map(String)).toEqual(["30", "530", "50", "550"])
      expect(page.getRotation().angle).toBe(rotation)
      expect(annot.has(PDFName.of("T"))).toBe(false)
    })
  }
})
