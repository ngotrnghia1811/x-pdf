import { createHash } from "node:crypto"
import { decodePDFRawStream, degrees, PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream, StandardFonts } from "@cantoo/pdf-lib"
import { describe, expect, it } from "vitest"
import { makeTestPdf } from "../make-test-pdf.mjs"
import { buildExportPdf, ExportError, NotOnDeviceError } from "../src/export/build-pdf"
import { planExport, type ExportPage } from "../src/export/export-plan"
import { inkMatrix } from "../src/export/ink-content"
import { pageRotate, pageScale, visibleBox } from "../src/export/page-box"
import { makeNotebookPdf } from "../src/export/notebook-pdf"
import { makeStroke } from "../src/ink/stroke-model"
import { mapOutline } from "../src/pages/outline-map"
import type { PageEntry } from "../src/pages/page-model"
import { readPdf } from "./pdf-read"

const sha = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex")
const noWait = async (): Promise<void> => {}

const PEN = makeStroke({ tool: "pen", color: "#1f4fbf", width: 3, points: [100, 100, 160, 130, 220, 100, 300, 160], device: "d", time: 1 })
const MARK = makeStroke({ tool: "highlighter", color: "#ffe500", width: 14, points: [60, 300, 400, 300], device: "d", time: 1 })

// Three pages of 400 x 600 with a text each, and a small outline.
const THREE = new Uint8Array(
  makeTestPdf({
    pages: [
      { lines: ["Alpha page"], width: 400, height: 600 },
      { lines: ["Beta page"], width: 400, height: 600 },
      { lines: ["Gamma page"], width: 400, height: 600 },
    ],
    outline: [
      { title: "Part A", page: 1, children: [{ title: "Section A1", page: 2 }] },
      { title: "Part B", page: 3 },
    ],
  }),
)
const THREE_SHA = sha(THREE)
const OTHER = new Uint8Array(makeTestPdf({ pages: [{ lines: ["Other one"], width: 300, height: 500 }, { lines: ["Other two"], width: 300, height: 500 }] }))
const OTHER_SHA = sha(OTHER)

function entry(n: number, patch: Partial<PageEntry> = {}): PageEntry {
  return { id: `p${n}`, inkKey: `page-${n}`, source: { kind: "own", n }, width: 400, height: 600, rotation: 0, orderKey: String(n), bookmarked: false, ...patch }
}

async function build(entries: PageEntry[], strokes: Record<string, ReturnType<typeof makeStroke>[]> = {}, withOutline = true): Promise<Uint8Array> {
  const pages = planExport(entries, THREE_SHA, (key) => strokes[key] ?? [])
  const files = new Map([
    [THREE_SHA, THREE],
    [OTHER_SHA, OTHER],
  ])
  return buildExportPdf(pages, THREE_SHA, {
    loadBytes: async (hash) => files.get(hash) ?? null,
    outline: withOutline ? mapOutline([{ title: "Part A", pageNumber: 1, items: [{ title: "Section A1", pageNumber: 2, items: [] }] }, { title: "Part B", pageNumber: 3, items: [] }], entries) : undefined,
    yieldNow: noWait,
  })
}

describe("export of a PDF", () => {
  it("keeps the pages, the text and the size when nothing changed", async () => {
    const bytes = await build([entry(1), entry(2), entry(3)])
    const facts = await readPdf(bytes)
    expect(facts.pages.map((p) => [p.width, p.height])).toEqual([[400, 600], [400, 600], [400, 600]])
    expect(facts.pages.map((p) => p.text.trim())).toEqual(["Alpha page", "Beta page", "Gamma page"])
    expect(facts.pages.every((p) => p.rotate === 0)).toBe(true)
  })

  it("never changes the original bytes", async () => {
    const before = sha(THREE)
    const copy = new Uint8Array(THREE)
    const pages = planExport([entry(1), entry(2)], before, () => [PEN])
    await buildExportPdf(pages, before, { loadBytes: async () => copy, yieldNow: noWait })
    expect(sha(copy)).toBe(before)
    expect(sha(THREE)).toBe(before)
  })

  it("follows the page order and leaves the deleted pages out", async () => {
    // The user moved page 3 to the front and deleted page 2.
    const bytes = await build([entry(3), entry(1)])
    const facts = await readPdf(bytes)
    expect(facts.pages.map((p) => p.text.trim())).toEqual(["Gamma page", "Alpha page"])
    expect(Buffer.from(bytes).includes("Beta page")).toBe(false)
  })

  it("adds the rotation of the user to the rotation of the page", async () => {
    const bytes = await build([entry(1, { rotation: 90 }), entry(2, { rotation: 270 }), entry(3)])
    const facts = await readPdf(bytes)
    expect(facts.pages.map((p) => p.rotate)).toEqual([90, 270, 0])
    expect(facts.pages.map((p) => [p.width, p.height])).toEqual([[600, 400], [600, 400], [400, 600]])
    expect(facts.pages[0]?.text.trim()).toBe("Alpha page")
  })

  it("joins pages of another PDF, also the same page twice", async () => {
    const joined = (n: number, id: string): PageEntry => entry(0, { id, inkKey: `page-${id}`, source: { kind: "joined", sha256: OTHER_SHA, n }, width: 300, height: 500 })
    const bytes = await build([entry(1), joined(2, "aaa"), joined(2, "bbb"), joined(1, "ccc")])
    const facts = await readPdf(bytes)
    expect(facts.pages.map((p) => p.text.trim())).toEqual(["Alpha page", "Other two", "Other two", "Other one"])
    expect(facts.pages.map((p) => [p.width, p.height])).toEqual([[400, 600], [300, 500], [300, 500], [300, 500]])
  })

  it("draws a blank, a lined and a grid page as vector lines", async () => {
    const template = (id: string, kind: "blank" | "lined" | "grid"): PageEntry => entry(0, { id, inkKey: `page-${id}`, source: { kind: "template", template: kind } })
    const bytes = await build([template("a", "blank"), template("b", "lined"), template("c", "grid")])
    const facts = await readPdf(bytes)
    expect(facts.pages.map((p) => [p.width, p.height])).toEqual([[400, 600], [400, 600], [400, 600]])
    const lengths = facts.pages.map((p) => p.pathLength)
    expect(lengths[0]).toBe(0)
    expect(lengths[1]).toBeGreaterThan(0)
    expect(lengths[2]).toBeGreaterThan(lengths[1] as number)
    expect(facts.pages[1]?.operators).toContain("paint:stroke")
    expect(facts.pages[2]?.operators).toContain("paint:stroke")
  })

  it("flattens the ink as stroked vector paths and keeps the text", async () => {
    const bytes = await build([entry(1), entry(2)], { "page-1": [MARK, PEN] })
    const facts = await readPdf(bytes)
    const ops = facts.pages[0]?.operators ?? []
    expect(ops.filter((op) => op === "paint:stroke").length).toBe(2)
    expect(ops).not.toContain("paintImageXObject")
    expect(facts.pages[0]?.text.trim()).toBe("Alpha page")
    expect(facts.pages[1]?.operators.filter((op) => op === "paint:fill").length).toBe(0)
    // The highlighter is see-through: the page has a graphics state with the alpha.
    const doc = await PDFDocument.load(bytes)
    const state = doc.getPage(0).node.Resources()?.lookup(PDFName.of("ExtGState"), PDFDict)
    expect(state?.entries().length).toBe(1)
  })

  it("multiplies the highlighter onto the page, so text under it stays dark", async () => {
    const bytes = await build([entry(1)], { "page-1": [MARK] })
    const doc = await PDFDocument.load(bytes)
    const states = doc.getPage(0).node.Resources()?.lookup(PDFName.of("ExtGState"), PDFDict)
    const entryValue = states?.entries()[0]?.[1]
    const gs = entryValue ? doc.context.lookup(entryValue, PDFDict) : undefined
    expect(gs?.get(PDFName.of("BM"))?.toString()).toBe("/Multiply")
    expect(gs?.get(PDFName.of("ca"))?.toString()).toBe("0.35")
  })

  it("writes the highlighter below the pen like the screen does", async () => {
    const bytes = await build([entry(1)], { "page-1": [PEN, MARK] })
    const doc = await PDFDocument.load(bytes)
    const contents = doc.getPage(0).node.Contents()
    if (!(contents instanceof PDFArray)) throw new Error("no content array")
    // The last stream is the ink. WHY the pen is drawn second although it was drawn first.
    const ink = Buffer.from(decodePDFRawStream(contents.lookup(contents.size() - 1, PDFRawStream)).decode()).toString("latin1")
    const state = ink.search(/\/GInk-\d+ gs/)
    expect(state).toBeGreaterThan(-1)
    expect(ink.indexOf("1 0.898 0 RG")).toBeGreaterThan(state)
    expect(ink.indexOf("1 0.898 0 RG")).toBeLessThan(ink.indexOf("0.122 0.31 0.749 RG"))
    // The state ends before the pen: the pen color comes after a "Q" line.
    expect(ink.slice(ink.indexOf("1 0.898 0 RG"), ink.indexOf("0.122 0.31 0.749 RG"))).toContain("\nQ\n")
  })

  it("keeps the table of contents for the pages that stay", async () => {
    const bytes = await build([entry(3), entry(1)])
    const facts = await readPdf(bytes)
    // Page 2 is gone, so "Section A1" moves up. Page 3 is now page 1.
    expect(facts.outline).toEqual([
      { title: "Part A", page: 2 },
      { title: "Part B", page: 1 },
    ])
  })

  it("exports a PDF with no outline", async () => {
    const bytes = await build([entry(1)], {}, false)
    expect((await readPdf(bytes)).outline).toEqual([])
  })

  it("stops with a plain message when the bytes are not on this device", async () => {
    const pages = planExport([entry(1)], THREE_SHA, () => [])
    await expect(buildExportPdf(pages, THREE_SHA, { loadBytes: async () => null, yieldNow: noWait })).rejects.toThrow(NotOnDeviceError)
    await expect(buildExportPdf(pages, THREE_SHA, { loadBytes: async () => null, yieldNow: noWait })).rejects.toThrow("Not on this device yet")
  })

  it("stops with a plain message when a joined PDF is missing", async () => {
    const joined = entry(0, { id: "zzz", inkKey: "page-zzz", source: { kind: "joined", sha256: OTHER_SHA, n: 1 } })
    const pages = planExport([entry(1), joined], THREE_SHA, () => [])
    await expect(buildExportPdf(pages, THREE_SHA, { loadBytes: async (hash) => (hash === THREE_SHA ? THREE : null), yieldNow: noWait })).rejects.toThrow("Not on this device yet")
  })

  it("rejects a page number that the PDF does not have", async () => {
    const pages = planExport([entry(9)], THREE_SHA, () => [])
    await expect(buildExportPdf(pages, THREE_SHA, { loadBytes: async () => THREE, yieldNow: noWait })).rejects.toThrow(ExportError)
  })

  it("does not copy a page that a link points to", async () => {
    // Page 1 has a link to page 3. The user deleted page 3.
    const doc = await PDFDocument.load(THREE)
    const pages = doc.getPages()
    const link = doc.context.obj({ Type: "Annot", Subtype: "Link", Rect: [10, 10, 100, 40], Dest: [pages[2]?.ref, PDFName.of("Fit")] })
    const uri = doc.context.obj({ Type: "Annot", Subtype: "Link", Rect: [10, 50, 100, 80], A: { S: "URI", URI: doc.context.obj("https://example.com") } })
    pages[0]?.node.set(PDFName.of("Annots"), doc.context.obj([doc.context.register(link), doc.context.register(uri)]))
    const source = await doc.save()
    const plan = planExport([entry(1), entry(2)], sha(source), () => [])
    const bytes = await buildExportPdf(plan, sha(source), { loadBytes: async () => source, yieldNow: noWait })
    expect(Buffer.from(bytes).includes("Gamma page")).toBe(false)
    const out = await PDFDocument.load(bytes)
    expect(out.getPageCount()).toBe(2)
    expect(out.getPage(0).node.Annots()?.size()).toBe(1)
  })
})

describe("the place of the ink on the page", () => {
  // The ink space is the pdf.js viewport at scale 1. A point of the ink goes
  // through the matrix of the export and then through the viewport of pdf.js.
  // It must come back to the same place.
  const cases = [
    { name: "rotate 0", rotate: 0, crop: undefined, unit: undefined },
    { name: "rotate 90", rotate: 90, crop: undefined, unit: undefined },
    { name: "rotate 180", rotate: 180, crop: undefined, unit: undefined },
    { name: "rotate 270", rotate: 270, crop: undefined, unit: undefined },
    { name: "rotate 90 with a crop box", rotate: 90, crop: [20, 30, 320, 480], unit: undefined },
    { name: "rotate 270 with a crop box and a media box that does not start at zero", rotate: 270, crop: [120, 130, 300, 500], unit: undefined },
    { name: "a user unit of 2", rotate: 0, crop: undefined, unit: 2 },
  ] as const

  for (const c of cases) {
    it(`maps the ink back to the same place: ${c.name}`, async () => {
      const doc = await PDFDocument.create()
      const page = doc.addPage([400, 600])
      if (c.name.includes("does not start at zero")) page.setMediaBox(100, 100, 300, 450)
      page.setRotation(degrees(c.rotate))
      if (c.crop) page.setCropBox(c.crop[0], c.crop[1], c.crop[2] - c.crop[0], c.crop[3] - c.crop[1])
      if (c.unit) page.node.set(PDFName.of("UserUnit"), doc.context.obj(c.unit))
      const facts = (await readPdf(await doc.save())).pages[0]
      if (!facts) throw new Error("no page")
      const box = visibleBox(page.getMediaBox(), page.getCropBox())
      const rotate = pageRotate(page.getRotation().angle)
      const scale = pageScale(box, rotate, facts.width)
      const [a, b, cc, d, e, f] = inkMatrix(box, rotate, scale)
      const [ta, tb, tc, td, te, tf] = facts.transform as [number, number, number, number, number, number]
      for (const [x, y] of [[0, 0], [37, 91], [facts.width, facts.height], [facts.width / 2, 10]] as const) {
        const px = a * x + cc * y + e
        const py = b * x + d * y + f
        const vx = ta * px + tc * py + te
        const vy = tb * px + td * py + tf
        expect(vx).toBeCloseTo(x, 3)
        expect(vy).toBeCloseTo(y, 3)
      }
    })
  }
})

describe("the notebook PDF", () => {
  it("is one A4 page", async () => {
    const facts = await readPdf(await makeNotebookPdf("blank"))
    expect(facts.pages).toHaveLength(1)
    expect(facts.pages[0]?.width).toBeCloseTo(595.28, 2)
    expect(facts.pages[0]?.height).toBeCloseTo(841.89, 2)
    expect(facts.pages[0]?.pathLength).toBe(0)
  })

  it("has the lines of a lined and of a grid page", async () => {
    const lined = (await readPdf(await makeNotebookPdf("lined"))).pages[0]
    const grid = (await readPdf(await makeNotebookPdf("grid"))).pages[0]
    expect(lined?.operators).toContain("paint:stroke")
    expect(grid?.operators).toContain("paint:stroke")
    expect(grid?.pathLength).toBeGreaterThan(lined?.pathLength ?? 0)
    const text = (bytes: Uint8Array): string => Buffer.from(bytes).toString("latin1")
    expect(text(await makeNotebookPdf("blank")).length).toBeLessThan(text(await makeNotebookPdf("grid")).length)
  })

  it("is a page that the export can copy with ink", async () => {
    const bytes = await makeNotebookPdf("lined")
    const hash = sha(bytes)
    const plan: ExportPage[] = [{ id: "p1", source: { kind: "pdf", sha256: hash, n: 1 }, width: 595.28, height: 841.89, rotation: 0, strokes: [PEN], items: [] }]
    const out = await readPdf(await buildExportPdf(plan, hash, { loadBytes: async () => bytes, yieldNow: noWait }))
    expect(out.pages[0]?.operators.filter((op) => op === "paint:stroke")).toHaveLength(2)
    expect(out.pages[0]?.operators).toContain("paint:stroke")
  })
})

describe("the pdf.js reader of these tests", () => {
  it("reads a font from pdf-lib text", async () => {
    const doc = await PDFDocument.create()
    const page = doc.addPage([200, 200])
    page.drawText("Hello", { font: await doc.embedFont(StandardFonts.Helvetica) })
    expect((await readPdf(await doc.save())).pages[0]?.text.trim()).toBe("Hello")
  })
})
