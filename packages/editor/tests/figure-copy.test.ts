import { describe, expect, it } from "vitest"
import * as Y from "yjs"
import { FigureCopyError, figureCopySize, isEmptyInk, renderFigureCopy } from "../src/figures/figure-copy"
import { figureCopyBytes, type FigureCopyDeps } from "../src/figures/figure-copy-job"
import { InkDoc } from "../src/ink/ink-doc"
import { PageList } from "../src/pages/page-list"
import { makePng } from "./png-fixture"

const PNG = makePng(40, 30)

function parts() {
  const doc = new Y.Doc()
  const ink = new InkDoc(doc, 1)
  const pageList = new PageList(ink, [{ width: 40, height: 30 }], "sha-pdf")
  const key = pageList.entries()[0]!.inkKey
  return { doc, ink, pageList, key }
}

function deps(open: ReturnType<typeof parts> | null): FigureCopyDeps {
  return {
    readPng: async () => PNG,
    loadBytes: async () => null,
    open: () => open,
  }
}

const FILE = { id: "abc", sha256: "sha-pdf", figure: "blog-figures/hero.png" }

describe("figure copy", () => {
  it("reads the pixel size from the PNG bytes", () => {
    expect(figureCopySize(PNG)).toEqual({ width: 40, height: 30 })
    expect(() => figureCopySize(new Uint8Array(30))).toThrow(FigureCopyError)
  })

  it("tells when a page holds no ink", () => {
    expect(isEmptyInk({ strokes: [], items: [] })).toBe(true)
    const open = parts()
    open.ink.items.addText(open.key, { x: 1, y: 2, w: 100, size: 14, color: "#000000", text: "a" })
    expect(isEmptyInk(open.ink.content(open.key))).toBe(false)
  })

  it("writes the plain picture, byte for byte, when no ink is left", async () => {
    const bytes = await renderFigureCopy(PNG, { strokes: [], items: [] }, { draw: async () => undefined })
    expect(bytes).toBe(PNG)
  })

  it("makes no copy for a figure that never had ink", async () => {
    expect(await figureCopyBytes(FILE, deps(parts()), false)).toBeNull()
  })

  it("writes the plain picture after all ink was erased, never nothing", async () => {
    const open = parts()
    const id = open.ink.items.addText(open.key, { x: 1, y: 2, w: 100, size: 14, color: "#000000", text: "a" })
    open.ink.items.remove(open.key, id)
    const bytes = await figureCopyBytes(FILE, deps(open), false)
    expect(bytes).toEqual(PNG)
  })

  it("lets Export write the plain picture of a figure with no ink", async () => {
    expect(await figureCopyBytes(FILE, deps(parts()), true)).toEqual(PNG)
  })
})
