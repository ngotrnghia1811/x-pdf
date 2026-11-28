import { PDFDocument } from "@cantoo/pdf-lib"
import { describe, expect, it } from "vitest"
import { figureId } from "../src/figures/figure-id"
import { makeFigurePdf } from "../src/figures/figure-pdf"
import { planFigures, type PlanEntry } from "../src/figures/figure-plan"
import type { FigureFile } from "../src/figures/figure-types"
import { makePng } from "./png-fixture"

function file(path: string, sha256 = "s1"): FigureFile {
  return { path, size: 10, sha256, width: 4, height: 3 }
}

function entry(id: string, figure: string, extra: Partial<PlanEntry> = {}): PlanEntry {
  return { id, figure, figureSha: "s1", trashed: false, gone: false, ...extra }
}

describe("figure id", () => {
  it("is 20 hex characters and the same for the same path", async () => {
    const a = await figureId("blog-figures/hero.png")
    expect(a).toMatch(/^[0-9a-f]{20}$/)
    expect(await figureId("blog-figures/hero.png")).toBe(a)
    expect(await figureId("blog-figures/other.png")).not.toBe(a)
    expect(await figureId("other-folder/hero.png")).not.toBe(a)
  })
})

describe("figure pdf", () => {
  it("makes one page with the pixel size of the picture in points", async () => {
    const bytes = await makeFigurePdf(makePng(7, 5), { width: 7, height: 5 })
    const doc = await PDFDocument.load(bytes)
    expect(doc.getPageCount()).toBe(1)
    expect(doc.getPage(0).getSize()).toEqual({ width: 7, height: 5 })
  })

  it("gives the same bytes for the same picture", async () => {
    const png = makePng(6, 4, (x, y) => [x * 30, y * 40, 9, 255])
    const a = await makeFigurePdf(png, { width: 6, height: 4 })
    const b = await makeFigurePdf(png, { width: 6, height: 4 })
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true)
    const other = await makeFigurePdf(makePng(6, 4), { width: 6, height: 4 })
    expect(Buffer.from(a).equals(Buffer.from(other))).toBe(false)
  })

  it("refuses bytes that are not a PNG", async () => {
    await expect(makeFigurePdf(new Uint8Array([1, 2, 3]), { width: 1, height: 1 })).rejects.toThrow()
  })
})

describe("planFigures", () => {
  it("adds a new PNG", () => {
    const hero = file("blog-figures/hero.png")
    expect(planFigures("blog-figures", [], [{ id: "a", file: hero }])).toEqual([{ kind: "add", id: "a", file: hero }])
  })

  it("does nothing when the bytes are the same", () => {
    expect(planFigures("blog-figures", [entry("a", "blog-figures/hero.png")], [{ id: "a", file: file("blog-figures/hero.png") }])).toEqual([])
  })

  it("replaces the picture when the bytes change", () => {
    const changed = file("blog-figures/hero.png", "s2")
    expect(planFigures("blog-figures", [entry("a", "blog-figures/hero.png")], [{ id: "a", file: changed }])).toEqual([{ kind: "replace", id: "a", file: changed }])
  })

  it("moves a vanished PNG to the Trash once", () => {
    const entries = [entry("a", "blog-figures/hero.png")]
    expect(planFigures("blog-figures", entries, [])).toEqual([{ kind: "gone", id: "a" }])
    expect(planFigures("blog-figures", [entry("a", "blog-figures/hero.png", { gone: true, trashed: true })], [])).toEqual([])
  })

  it("does not trash again a gone figure that a person restored", () => {
    expect(planFigures("blog-figures", [entry("a", "blog-figures/hero.png", { gone: true })], [])).toEqual([])
  })

  it("leaves a figure that a person trashed in the Trash", () => {
    expect(planFigures("blog-figures", [entry("a", "blog-figures/hero.png", { trashed: true })], [{ id: "a", file: file("blog-figures/hero.png") }])).toEqual([])
    expect(planFigures("blog-figures", [entry("a", "blog-figures/hero.png", { trashed: true })], [])).toEqual([])
  })

  it("brings a figure back when the PNG comes back, with the new picture if it changed", () => {
    const back = file("blog-figures/hero.png", "s2")
    const entries = [entry("a", "blog-figures/hero.png", { gone: true, trashed: true })]
    expect(planFigures("blog-figures", entries, [{ id: "a", file: back }])).toEqual([
      { kind: "back", id: "a", restore: true },
      { kind: "replace", id: "a", file: back },
    ])
    expect(planFigures("blog-figures", [entry("a", "blog-figures/hero.png", { gone: true })], [{ id: "a", file: file("blog-figures/hero.png") }])).toEqual([{ kind: "back", id: "a", restore: false }])
  })

  it("leaves the figures of another folder alone", () => {
    expect(planFigures("blog-figures", [entry("a", "old-figures/hero.png")], [])).toEqual([])
  })
})
