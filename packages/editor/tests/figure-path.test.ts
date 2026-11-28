import { describe, expect, it } from "vitest"
import { FIGURE_MAX_PIXELS, figureCopyPath, figureFolders, figureSizeProblem, figureTitle, folderName, inFigureFolder, isFigureCopy, isFigurePng, isSafeFigurePath, pngSize } from "../src/figures/figure-path"

function header(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(33)
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52])
  const view = new DataView(bytes.buffer)
  view.setUint32(16, width)
  view.setUint32(20, height)
  return bytes
}

describe("figure names", () => {
  it("counts a PNG as a figure and a copy as no figure", () => {
    expect(isFigurePng("hero.png")).toBe(true)
    expect(isFigurePng("Hero.PNG")).toBe(true)
    expect(isFigurePng("hero (ink).png")).toBe(false)
    expect(isFigurePng("hero (INK).PNG")).toBe(false)
    expect(isFigurePng(".hidden.png")).toBe(false)
    expect(isFigurePng("deck.pptx")).toBe(false)
    expect(isFigurePng("make.py")).toBe(false)
    expect(isFigureCopy("a (ink).png")).toBe(true)
    expect(isFigureCopy("a(ink).png")).toBe(false)
  })

  it("names the copy next to the figure", () => {
    expect(figureCopyPath("blog-figures/hero.png")).toBe("blog-figures/hero (ink).png")
    expect(figureCopyPath("blog-figures/a/b.png")).toBe("blog-figures/a/b (ink).png")
    expect(figureCopyPath("blog-figures/hero (ink).png")).toBeNull()
    expect(figureCopyPath("blog-figures/notes.txt")).toBeNull()
  })

  it("gives the title and the folders", () => {
    expect(figureTitle("blog-figures/a/hero.png")).toBe("hero")
    expect(figureFolders("blog-figures/a/hero.png")).toEqual(["blog-figures", "a"])
    expect(figureFolders("blog-figures/hero.png")).toEqual(["blog-figures"])
  })

  it("refuses a path that leaves the folder", () => {
    expect(isSafeFigurePath("blog-figures/a.png")).toBe(true)
    expect(isSafeFigurePath("blog-figures/../a.png")).toBe(false)
    expect(isSafeFigurePath("/etc/a.png")).toBe(false)
    expect(isSafeFigurePath("blog-figures//a.png")).toBe(false)
    expect(isSafeFigurePath("a.png")).toBe(false)
    expect(isSafeFigurePath("blog-figures/./a.png")).toBe(false)
  })
})

describe("PNG size", () => {
  it("reads the size from the header", () => {
    expect(pngSize(header(2560, 1440))).toEqual({ width: 2560, height: 1440 })
  })

  it("answers null for a file that is no PNG", () => {
    expect(pngSize(new Uint8Array(0))).toBeNull()
    expect(pngSize(new Uint8Array(30))).toBeNull()
    expect(pngSize(header(0, 10))).toBeNull()
    const jpeg = header(10, 10)
    jpeg[1] = 0x51
    expect(pngSize(jpeg)).toBeNull()
  })

  it("refuses a picture over the limit with a plain sentence", () => {
    expect(figureSizeProblem({ width: 2560, height: 1440 })).toBeNull()
    expect(figureSizeProblem(null)).toBe("is not a PNG picture")
    const side = Math.ceil(Math.sqrt(FIGURE_MAX_PIXELS)) + 1
    expect(figureSizeProblem({ width: side, height: side })).toContain("more than the limit of 25 million")
  })

  it("names the figure folder and tells which figures lie in it", () => {
    expect(folderName("/Users/me/Documents/blog-figures/")).toBe("blog-figures")
    expect(folderName("")).toBe("")
    expect(inFigureFolder("blog-figures/a/hero.png", "/Users/me/blog-figures")).toBe(true)
    expect(inFigureFolder("other/hero.png", "/Users/me/blog-figures")).toBe(false)
    expect(inFigureFolder("blog-figures/hero.png", "")).toBe(false)
    // A folder with a similar name is a different folder.
    expect(inFigureFolder("blog-figures-old/hero.png", "/Users/me/blog-figures")).toBe(false)
  })
})
