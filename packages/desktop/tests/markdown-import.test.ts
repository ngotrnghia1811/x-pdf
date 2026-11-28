import { describe, expect, it, vi } from "vitest"
import { cutError, errorReason, findBrowser, findTool, imgTag, isNumberCaption, missingTool, pandocArgs, pictureKind, pictureRoots, puppeteerConfig, warningText } from "../src/main/markdown-options"
import { prepareMedia } from "../src/main/markdown-media"
import { ImportTimeout, runImportTool } from "../src/main/markdown-process"
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { MARKDOWN_HEADER } from "../src/main/markdown-style"

describe("Markdown options", () => {
  it("uses the review look and literal paths with spaces and quotes", () => {
    const args = pandocArgs("/a b/'input.json", "/out.pdf", "/source files", "/Library/TeX/texbin/xelatex", "/filter.lua", "/header.tex")
    expect(args[0]).toBe("/a b/'input.json")
    for (const value of ["papersize=letter", "fontsize=8pt", "documentclass=extarticle", "mainfont=Arial Unicode MS", "monofont=Menlo", "geometry:left=2.4cm", "geometry:top=1.2cm", "--resource-path=/source files", "--pdf-engine=/Library/TeX/texbin/xelatex", "--highlight-style=kate", "--lua-filter=/filter.lua", "--include-in-header=/header.tex"]) expect(args).toContain(value)
    expect(args.slice(args.indexOf("-f"), args.indexOf("-f") + 2)).toEqual(["-f", "json"])
    expect(MARKDOWN_HEADER).toContain('\\count255="226A')
    expect(MARKDOWN_HEADER).not.toMatch(/"[0-9A-F]*[a-f]/)
  })
  it("looks up full executable paths without the Dock PATH", async () => {
    expect(await findTool("pandoc", async (file) => file === "/usr/local/bin/pandoc")).toBe("/usr/local/bin/pandoc")
    expect(await findTool("xelatex", async (file) => file === "/Library/TeX/texbin/xelatex")).toBe("/Library/TeX/texbin/xelatex")
    expect(await findTool("mmdc", async () => false)).toBeNull()
    expect(missingTool("pandoc")).toContain("brew install pandoc")
    expect(missingTool("xelatex")).toContain("MacTeX")
  })
  it("points Mermaid at an installed Chromium browser and keeps the first error line", async () => {
    expect(await findBrowser(async (file) => file.includes("Google Chrome"))).toBe("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome")
    expect(await findBrowser(async (file) => file.includes("Brave"))).toBe("/Applications/Brave Browser.app/Contents/MacOS/Brave Browser")
    expect(await findBrowser(async () => false)).toBeNull()
    expect(puppeteerConfig("/b")).toEqual({ headless: true, args: ["--no-first-run", "--no-default-browser-check"], executablePath: "/b" })
    expect(puppeteerConfig(null)).toEqual({ headless: true, args: ["--no-first-run", "--no-default-browser-check"] })
    expect(errorReason(new Error("Generating single mermaid chart\n\nError: Could not find Chrome (ver. 151).\nmore"))).toBe("Error: Could not find Chrome (ver. 151).")
    expect(errorReason("x".repeat(300))).toHaveLength(141)
    expect(warningText({ pictures: 0, mermaid: 2, noMermaid: false, mermaidReason: "Error: Could not find Chrome" })).toBe("2 Mermaid diagrams failed. Code kept. Reason: Error: Could not find Chrome")
  })
  it("tries the folder of the .md file, then up to 4 parent folders, never home or the root", () => {
    expect(pictureRoots("/h/Documents/x-editor/BLOGPOST", "/h")).toEqual(["/h/Documents/x-editor/BLOGPOST", "/h/Documents/x-editor", "/h/Documents"])
    expect(pictureRoots("/h", "/h")).toEqual(["/h"])
    expect(pictureRoots("/a/b/c/d/e/f/g", "/h")).toEqual(["/a/b/c/d/e/f/g", "/a/b/c/d/e/f", "/a/b/c/d/e", "/a/b/c/d", "/a/b/c"])
    expect(pictureRoots("/a/b", "/h")).toEqual(["/a/b", "/a"])
    expect(pictureRoots("/a", "/h")).toEqual(["/a"])
  })
  it("reads an img tag with double or single quotes and refuses other HTML", () => {
    expect(imgTag('<img src="blog-figures/a.png" alt="1.00" width="876">')).toEqual({ src: "blog-figures/a.png", alt: "1.00" })
    expect(imgTag("<IMG ALT='Two words' SRC='a b.png' />")).toEqual({ src: "a b.png", alt: "Two words" })
    expect(imgTag('<img src="a.png?x=1&amp;y=2">')).toEqual({ src: "a.png?x=1&y=2", alt: "" })
    for (const html of ['<img alt="no source">', "<b>bold</b>", '<imgx src="a.png">', '<img src="a.png"> text']) expect(imgTag(html)).toBeNull()
  })
  it("treats only a number as an empty caption", () => {
    const caption = (...text: string[]) => [null, [{ t: "Plain", c: text.map((word) => word === " " ? { t: "Space" } : { t: "Str", c: word }) }]]
    for (const text of [["1.00"], ["2"], ["0,75"], [" ", "1.00"]]) expect(isNumberCaption(caption(...text))).toBe(true)
    for (const text of [["Overview"], ["Figure", " ", "1"], ["1.00x"], ["1", " ", "2"]]) expect(isNumberCaption(caption(...text))).toBe(false)
    expect(isNumberCaption([null, []])).toBe(false)
  })
  it("cuts to eight lines and 240 characters per line", () => {
    const lines = cutError(Array.from({ length: 12 }, (_, i) => `${i} ` + "x".repeat(500)).join("\r\n")).split("\n")
    expect(lines).toHaveLength(8)
    expect(lines.every((line) => line.length === 241 && line.endsWith("…"))).toBe(true)
    expect(cutError("\nShort\n")).toBe("Short")
  })
  it("routes unsupported picture formats to conversion or alt text", () => {
    for (const ext of ["PNG", "jpg", "jpeg", "pdf"]) expect(pictureKind(`a.${ext}`)).toBe("direct")
    expect(pictureKind("a.SVG")).toBe("svg")
    for (const ext of ["webp", "GIF"]) expect(pictureKind(`a.${ext}`)).toBe("raster")
    expect(pictureKind("a.bmp")).toBe("alt")
    expect(warningText({ pictures: 1, mermaid: 1, noMermaid: true })).toMatch(/1 missing.*mmdc is missing.*1 Mermaid diagram failed/)
  })
})

describe("Markdown media fallback", () => {
  it("keeps missing images as italic alt text and Mermaid as code without mmdc", async () => {
    const warnings = { pictures: 0, mermaid: 0, noMermaid: false }
    const ast = { blocks: [
      { t: "Para", c: [{ t: "Image", c: [["", [], []], [{ t: "Str", c: "Lost" }], ["missing.png", ""]] }] },
      { t: "CodeBlock", c: [["", ["mermaid"], []], "flowchart LR\n A --> B"] },
    ] }
    const result = JSON.parse(await prepareMedia(JSON.stringify(ast), { sourceDir: "/missing", temp: os.tmpdir(), mmdc: null, rsvg: null, sips: null, warnings, run: async () => { throw new Error("Unexpected run") } }))
    expect(result.blocks[0].c[0]).toEqual({ t: "Emph", c: [{ t: "Str", c: "Lost" }] })
    expect(result.blocks[1].t).toBe("CodeBlock")
    expect(result.blocks[1].c[0][1]).toEqual([])
    expect(warnings).toEqual({ pictures: 1, mermaid: 0, noMermaid: true })
  })
  it("removes the repeated caption of a missing picture", async () => {
    const ast = { blocks: [{ t: "Figure", c: [["", [], []], [null, [{ t: "Plain", c: [{ t: "Str", c: "Lost" }] }]],
      [{ t: "Plain", c: [{ t: "Image", c: [["", [], []], [{ t: "Str", c: "Lost" }], ["missing.png", ""]] }] }]] }] }
    const result = JSON.parse(await prepareMedia(JSON.stringify(ast), { sourceDir: "/missing", temp: os.tmpdir(), mmdc: null, rsvg: null, sips: null,
      warnings: { pictures: 0, mermaid: 0, noMermaid: false }, run: async () => "" }))
    expect(result.blocks[0].t).toBe("Div")
    expect(JSON.stringify(result).match(/Lost/g)).toHaveLength(1)
  })
  it("keeps failed diagrams as code but propagates a whole-import timeout", async () => {
    const temp = await mkdtemp(path.join(os.tmpdir(), "x-pdf-md-test-"))
    try {
      const ast = JSON.stringify({ blocks: [{ t: "CodeBlock", c: [["", ["mermaid"], []], "broken diagram"] }] })
      const warnings = { pictures: 0, mermaid: 0, noMermaid: false }
      const opts = { sourceDir: temp, temp, mmdc: "/fake/mmdc", rsvg: null, sips: null, warnings }
      const result = await prepareMedia(ast, { ...opts, run: async () => { throw new Error("Bad diagram") } })
      expect(JSON.parse(result).blocks[0].t).toBe("CodeBlock")
      expect(warnings.mermaid).toBe(1)
      expect(warnings).toMatchObject({ mermaidReason: "Bad diagram" })
      expect(await readdir(temp)).toHaveLength(1)
      await expect(prepareMedia(ast, { ...opts, run: async () => { throw new ImportTimeout() } })).rejects.toThrow("120 seconds")
    } finally { await rm(temp, { recursive: true, force: true }) }
  })
  it("finds a picture in a parent folder, like x-editor, and reads a raw img tag", async () => {
    const top = await mkdtemp(path.join(os.tmpdir(), "x-pdf-md-roots-"))
    try {
      await mkdir(path.join(top, "figures"), { recursive: true })
      await mkdir(path.join(top, "posts"), { recursive: true })
      await writeFile(path.join(top, "figures", "a.png"), "x")
      await writeFile(path.join(top, "posts", "own.png"), "x")
      await writeFile(path.join(top, "figures", "own.png"), "x")
      const warnings = { pictures: 0, mermaid: 0, noMermaid: false }
      const sourceDir = path.join(top, "posts")
      const image = (name: string, alt = "Alt") => ({ t: "Image", c: [["", [], []], [{ t: "Str", c: alt }], [name, ""]] })
      const ast = { blocks: [
        { t: "Para", c: [image("figures/a.png")] },
        { t: "Para", c: [image("own.png")] },
        { t: "Para", c: [{ t: "RawInline", c: ["html", '<img src="figures/a.png" alt="Raw" width="876">'] }] },
        { t: "Para", c: [{ t: "RawInline", c: ["html", "<b>bold</b>"] }] },
        { t: "Para", c: [image("figures/none.png")] },
      ] }
      const result = JSON.parse(await prepareMedia(JSON.stringify(ast), { sourceDir, roots: [sourceDir, top], temp: top, mmdc: null, rsvg: null, sips: null, warnings, run: async () => "" }))
      expect(result.blocks[0].c[0].c[2][0]).toBe(path.join(top, "figures", "a.png"))
      expect(result.blocks[1].c[0].c[2][0]).toBe(path.join(top, "posts", "own.png"))
      expect(result.blocks[2].c[0]).toEqual({ t: "Image", c: [["", [], []], [{ t: "Str", c: "Raw" }], [path.join(top, "figures", "a.png"), ""]] })
      expect(result.blocks[3].c[0].t).toBe("RawInline")
      expect(result.blocks[4].c[0].t).toBe("Emph")
      expect(warnings.pictures).toBe(1)
      const own = await prepareMedia(JSON.stringify({ blocks: [{ t: "Para", c: [image("figures/a.png")] }] }), { sourceDir, temp: top, mmdc: null, rsvg: null, sips: null, warnings: { pictures: 0, mermaid: 0, noMermaid: false }, run: async () => "" })
      expect(JSON.parse(own).blocks[0].c[0].t).toBe("Emph")
    } finally { await rm(top, { recursive: true, force: true }) }
  })
  it("drops a caption that is only a number and keeps a real caption", async () => {
    const temp = await mkdtemp(path.join(os.tmpdir(), "x-pdf-md-caption-"))
    try {
      await writeFile(path.join(temp, "p.png"), "x")
      const figure = (alt: string) => ({ t: "Figure", c: [["", [], []], [null, [{ t: "Plain", c: [{ t: "Str", c: alt }] }]],
        [{ t: "Plain", c: [{ t: "Image", c: [["", [], []], [{ t: "Str", c: alt }], ["p.png", ""]] }] }]] })
      const result = JSON.parse(await prepareMedia(JSON.stringify({ blocks: [figure("1.00"), figure("Overview")] }), { sourceDir: temp, temp, mmdc: null, rsvg: null, sips: null,
        warnings: { pictures: 0, mermaid: 0, noMermaid: false }, run: async () => "" }))
      expect(result.blocks[0].t).toBe("Div")
      expect(result.blocks[0].c[1][0].c[0].t).toBe("Image")
      expect(result.blocks[1].t).toBe("Figure")
      expect(result.blocks[1].c[1]).toEqual([null, [{ t: "Plain", c: [{ t: "Str", c: "Overview" }] }]])
    } finally { await rm(temp, { recursive: true, force: true }) }
  })
  it("drops the fig: title of a number-only picture in pandoc 2 and keeps a real caption", async () => {
    const temp = await mkdtemp(path.join(os.tmpdir(), "x-pdf-md-fig-"))
    try {
      await writeFile(path.join(temp, "p.png"), "x")
      const lone = (alt: string, title: string) => ({ t: "Para", c: [{ t: "Image", c: [["", [], []], [{ t: "Str", c: alt }], ["p.png", title]] }] })
      const result = JSON.parse(await prepareMedia(JSON.stringify({ blocks: [lone("1.00", "fig:"), lone("Overview", "fig:"), lone("1.00", "")] }), { sourceDir: temp, temp, mmdc: null, rsvg: null, sips: null,
        warnings: { pictures: 0, mermaid: 0, noMermaid: false }, run: async () => "" }))
      expect(result.blocks[0].c[0].c[1]).toEqual([])
      expect(result.blocks[0].c[0].c[2][1]).toBe("")
      expect(result.blocks[1].c[0].c[2][1]).toBe("fig:")
      expect(result.blocks[1].c[0].c[1]).toEqual([{ t: "Str", c: "Overview" }])
      expect(result.blocks[2].c[0].c[1]).toEqual([{ t: "Str", c: "1.00" }])
    } finally { await rm(temp, { recursive: true, force: true }) }
  })
  it("kills a timed-out child process", async () => {
    await expect(runImportTool(process.execPath, ["-e", "setInterval(() => {}, 1000)"], os.tmpdir(), Date.now() + 100)).rejects.toThrow("120 seconds")
  })
  it("also kills a detached grandchild like headless Chrome", async () => {
    const temp = await mkdtemp(path.join(os.tmpdir(), "x-pdf-md-process-"))
    const record = path.join(temp, "pid")
    try {
      const script = `const {spawn}=require('node:child_process'); const {writeFileSync}=require('node:fs'); const child=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{detached:true,stdio:'ignore'}); writeFileSync(process.argv[1],String(child.pid)); setInterval(()=>{},1000)`
      await expect(runImportTool(process.execPath, ["-e", script, record], temp, Date.now() + 500)).rejects.toThrow("120 seconds")
      const pid = Number(await readFile(record, "utf8"))
      await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow(), { timeout: 3000 })
    } finally { await rm(temp, { recursive: true, force: true }) }
  })
})
