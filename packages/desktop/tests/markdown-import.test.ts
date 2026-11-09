import { describe, expect, it, vi } from "vitest"
import { cutError, findTool, missingTool, pandocArgs, pictureKind, warningText } from "../src/main/markdown-options"
import { prepareMedia } from "../src/main/markdown-media"
import { ImportTimeout, runImportTool } from "../src/main/markdown-process"
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises"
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
      expect(await readdir(temp)).toHaveLength(1)
      await expect(prepareMedia(ast, { ...opts, run: async () => { throw new ImportTimeout() } })).rejects.toThrow("120 seconds")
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
