import { describe, expect, it, vi } from "vitest"
import type { MarkdownResult, XPdfHost } from "../src/host/host-api"
import { canImportMarkdown, markdownMenuItems } from "../src/list/markdown-menu"
import { isMarkdown, MarkdownImport } from "../src/list/markdown-import"

describe("Markdown import in the file list", () => {
  it("hides the menu entry without the import bridge", () => {
    expect(canImportMarkdown(null)).toBe(false)
    expect(canImportMarkdown({})).toBe(false)
    expect(markdownMenuItems(undefined)).toEqual([])
    const run = vi.fn()
    expect(canImportMarkdown({ importMarkdown: async () => ({ ok: false, error: "test" }) })).toBe(true)
    expect(markdownMenuItems(run).map((entry) => entry.label)).toEqual(["Import Markdown"])
    markdownMenuItems(run)[0]!.run?.()
    expect(run).toHaveBeenCalledOnce()
  })
  it("recognizes Markdown file extensions, not PDF files", () => {
    expect(isMarkdown("a.MD")).toBe(true)
    expect(isMarkdown("a.markdown")).toBe(true)
    expect(isMarkdown("a.pdf")).toBe(false)
  })
  it("blocks a duplicate while busy and keeps the chosen group", async () => {
    let finish!: (value: MarkdownResult) => void
    const importFile = vi.fn(() => new Promise<MarkdownResult>((resolve) => { finish = resolve }))
    const busy = vi.fn(), message = vi.fn(), add = vi.fn(async () => undefined)
    const host = { importMarkdown: importFile } as unknown as XPdfHost
    const importer = new MarkdownImport({ host, busy, message, add })
    const first = importer.run("/test folder/name.md", "group-1")
    await importer.run("/test folder/name.md", "group-2")
    expect(importFile).toHaveBeenCalledOnce()
    expect(busy).toHaveBeenCalledWith("Importing name.md…")
    finish({ ok: true, name: "name.pdf", bytes: new Uint8Array([1]), note: "1 missing picture." })
    await first
    expect(add).toHaveBeenCalledWith("name.pdf", new Uint8Array([1]), "group-1")
    expect(message).toHaveBeenCalledWith("Imported name.pdf. 1 missing picture.")
    expect(busy).toHaveBeenLastCalledWith("")
  })
  it("shows errors, releases the pending path, and never adds failed bytes", async () => {
    const add = vi.fn(), message = vi.fn(), busy = vi.fn()
    const convert = vi.fn(async (): Promise<MarkdownResult> => ({ ok: false, error: "Markdown import failed\nTool error" }))
    const importer = new MarkdownImport({ host: { importMarkdown: convert } as unknown as XPdfHost, add, message, busy })
    await importer.run("/a.md", null)
    await importer.run("/a.md", null)
    expect(convert).toHaveBeenCalledTimes(2)
    expect(add).not.toHaveBeenCalled()
    expect(message).toHaveBeenCalledWith("Markdown import failed\nTool error")
    expect(busy).toHaveBeenLastCalledWith("")
  })
})
