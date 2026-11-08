import { readFileSync } from "node:fs"
import { createHash } from "node:crypto"
import path from "node:path"
import { fileURLToPath } from "node:url"
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs"
import { describe, expect, it } from "vitest"
import { makeTestPdf } from "../make-test-pdf.mjs"
import { buildExportPdf, ExportError } from "../src/export/build-pdf"
import type { ExportPage } from "../src/export/export-plan"
import { textContent } from "../src/export/text-content"
import { textLines } from "../src/ink/item-geometry"
import type { PageItem } from "../src/ink/page-items"
import { BASELINE, LINE_HEIGHT } from "../src/ink/text-layout"

// Unit 3.1: the text boxes in the Export are real text. The lines are the lines
// of the screen, the font is embedded with a subset, and Preview can select
// the words.

const HERE = path.dirname(fileURLToPath(import.meta.url))
const FONT = new Uint8Array(readFileSync(path.join(HERE, "..", "src", "assets", "fonts", "NotoSans-Regular.ttf")))
const PDF = new Uint8Array(makeTestPdf({ pages: [{ lines: ["Under the box"], width: 400, height: 600 }] }))
const SHA = createHash("sha256").update(PDF).digest("hex")
const noWait = async (): Promise<void> => {}

function box(patch: Partial<PageItem>): PageItem {
  return { id: "t1", kind: "text", t: 1, x: 40, y: 100, w: 180, size: 16, color: "#1f4fbf", text: "", boxes: [], ...patch }
}

function plan(items: PageItem[], rotation: 0 | 90 = 0): ExportPage[] {
  return [{ id: "p1", source: { kind: "pdf", sha256: SHA, n: 1 }, width: 400, height: 600, rotation, strokes: [], items }]
}

async function build(items: PageItem[], rotation: 0 | 90 = 0): Promise<Uint8Array> {
  return buildExportPdf(plan(items, rotation), SHA, { loadBytes: async () => PDF, loadFont: async () => FONT, yieldNow: noWait })
}

interface TextLineFact {
  str: string
  x: number
  y: number
}

async function readLines(bytes: Uint8Array): Promise<TextLineFact[]> {
  const task = pdfjs.getDocument({ data: bytes.slice(), verbosity: 0, useSystemFonts: false })
  const doc = await task.promise
  const page = await doc.getPage(1)
  const content = await page.getTextContent()
  const lines = content.items.flatMap((item) => ("str" in item && item.str.trim() !== "" ? [{ str: item.str, x: item.transform[4] as number, y: item.transform[5] as number }] : []))
  await task.destroy()
  return lines
}

const TEXT = "Xin chào, Nghĩa. Hôm nay trời đẹp quá, mình đi dạo ở công viên nhé. The office final offer: well-known."

describe("text boxes in the export", () => {
  it("writes the lines of the screen as real text, with the Vietnamese letters", async () => {
    const item = box({ text: TEXT })
    const expected = textLines(item).map((line) => line.text.trim())
    expect(expected.length).toBeGreaterThan(3)
    const lines = (await readLines(await build([item]))).filter((line) => line.str !== "Under the box")
    expect(lines.map((line) => line.str.trim())).toEqual(expected)
  })

  it("keeps every Vietnamese letter as the same text after the export", async () => {
    const letters = "àáảãạ ăằắẳẵặ âầấẩẫậ èéẻẽẹ êềếểễệ ìíỉĩị òóỏõọ ôồốổỗộ ơờớởỡợ ùúủũụ ưừứửữự ỳýỷỹỵ đ ÀÁẢÃẠ ĂẰẮẲẴẶ ÂẦẤẨẪẬ ÈÉẺẼẸ ÊỀẾỂỄỆ ÌÍỈĨỊ ÒÓỎÕỌ ÔỒỐỔỖỘ ƠỜỚỞỠỢ ÙÚỦŨỤ ƯỪỨỬỮỰ ỲÝỶỸỴ Đ"
    const item = box({ text: letters, x: 20, w: 360, size: 10 })
    const lines = (await readLines(await build([item]))).filter((line) => line.str !== "Under the box")
    expect(lines.map((line) => line.str).join(" ").replace(/\s+/g, " ").trim()).toBe(letters)
  })

  it("puts each line at the baseline of the screen layout", async () => {
    const item = box({ text: TEXT })
    const lines = (await readLines(await build([item]))).filter((line) => line.str !== "Under the box")
    lines.forEach((line, index) => {
      expect(line.x).toBeCloseTo(item.x, 1)
      expect(line.y).toBeCloseTo(600 - (item.y + (BASELINE + index * LINE_HEIGHT) * item.size), 1)
    })
  })

  it("embeds a subset of the font, not the whole file", async () => {
    const bytes = await build([box({ text: "Xin chào" })])
    expect(bytes.length).toBeLessThan(FONT.length / 3)
    expect(Buffer.from(bytes).toString("latin1")).toContain("NotoSans")
  })

  it("keeps the words readable on a turned page", async () => {
    const lines = await readLines(await build([box({ text: "Turned page text" })], 90))
    expect(lines.map((line) => line.str).join(" ")).toContain("Turned page text")
  })

  it("writes nothing for a box with no letters and needs no font then", async () => {
    const bytes = await buildExportPdf(plan([box({ text: "   " })]), SHA, { loadBytes: async () => PDF, yieldNow: noWait })
    expect((await readLines(bytes)).map((line) => line.str)).toEqual(["Under the box"])
  })

  it("fails with a plain message when the font does not load", async () => {
    const failing = buildExportPdf(plan([box({ text: "Hi" })]), SHA, {
      loadBytes: async () => PDF,
      loadFont: async () => {
        throw new Error("offline")
      },
      yieldNow: noWait,
    })
    await expect(failing).rejects.toBeInstanceOf(ExportError)
    await expect(failing).rejects.toThrow(/font/i)
  })
})

describe("text content operators", () => {
  it("turns the letters up in the flipped ink space", () => {
    const content = textContent([box({ text: "Hi", x: 10, y: 20, size: 12 })], [1, 0, 0, -1, 0, 600], "/F1", (line) => `<${line.length}>`)
    expect(content).toContain("q 1 0 0 -1 0 600 cm")
    expect(content).toContain("/F1 12 Tf 1 0 0 -1 10")
    expect(content).toContain("<2> Tj")
    expect(content).toContain("0.122 0.31 0.749 rg")
  })

  it("gives an empty string when there is no text", () => {
    expect(textContent([box({ text: "" }), box({ kind: "hl", boxes: [0, 0, 5, 5] })], [1, 0, 0, -1, 0, 600], "/F1", () => "<>")).toBe("")
  })
})
