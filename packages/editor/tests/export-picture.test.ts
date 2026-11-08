import { createHash } from "node:crypto"
import { decodePDFRawStream, PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream } from "@cantoo/pdf-lib"
import { describe, expect, it } from "vitest"
import { buildExportPdf, NotOnDeviceError } from "../src/export/build-pdf"
import type { ExportPage } from "../src/export/export-plan"
import type { PictureItem } from "../src/ink/picture-item"

const PNG = new Uint8Array(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aDv8AAAAASUVORK5CYII=", "base64"))
const sha = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex")

describe("Export pictures", () => {
  for (const rotation of [0, 90, 180, 270] as const) {
    it(`embeds the cropped picture under ink at page turn ${rotation}, without changing the source`, async () => {
      const source = await PDFDocument.create()
      source.addPage([612, 792])
      const original = await source.save()
      const before = sha(original)
      const picture: PictureItem = { id: "p", kind: "pic", t: 0, x: 120, y: 130, w: 100, h: 90, sha256: sha(PNG), crop: [0.1, 0.1, 0.6, 1], naturalWidth: 1, naturalHeight: 1, device: "a", size: 0, color: "#000000", text: "", boxes: [] }
      const plan: ExportPage = { id: "p1", width: 612, height: 792, rotation, source: { kind: "pdf", sha256: before, n: 1 }, strokes: [], items: [picture] }
      const bytes = await buildExportPdf([plan], before, { loadBytes: async (hash) => hash === before ? original : PNG })
      const out = await PDFDocument.load(bytes)
      const page = out.getPage(0)
      const objects = page.node.Resources()!.lookup(PDFName.of("XObject"), PDFDict)
      expect(objects.keys()).toHaveLength(1)
      const image = objects.lookup(objects.keys()[0]!)
      expect(image).toBeInstanceOf(PDFRawStream)
      expect((image as PDFRawStream).dict.lookup(PDFName.of("Subtype"))).toBe(PDFName.of("Image"))
      const streams = page.node.Contents() as PDFArray
      const content = streams.asArray().map((ref) => out.context.lookup(ref)).filter((v): v is PDFRawStream => v instanceof PDFRawStream).map((v) => Buffer.from(decodePDFRawStream(v).decode()).toString()).join("\n")
      expect(content).toContain("120 130 100 90 re W n")
      expect(content).toMatch(/\/Picture[^ ]* Do/)
      expect(page.getRotation().angle).toBe(rotation)
      expect(sha(original)).toBe(before)
      await expect(buildExportPdf([plan], before, { loadBytes: async (hash) => hash === before ? original : null })).rejects.toBeInstanceOf(NotOnDeviceError)
    })
  }
})
