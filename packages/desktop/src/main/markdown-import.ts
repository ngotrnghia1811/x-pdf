import { constants } from "node:fs"
import { access, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import filter from "./markdown-style.lua?raw"
import type { MarkdownResult } from "../../../editor/src/host/host-api"
import { prepareMedia } from "./markdown-media"
import { cutError, findBrowser, findTool, missingTool, pandocArgs, pictureRoots, puppeteerConfig, warningText } from "./markdown-options"
import { runImportTool } from "./markdown-process"
import { MARKDOWN_HEADER } from "./markdown-style"

const pending = new Set<string>()
const executable = async (file: string): Promise<boolean> => {
  try { await access(file, constants.X_OK); return true } catch { return false }
}

export async function importMarkdown(file: string): Promise<MarkdownResult> {
  let temp: string | null = null
  let source = ""
  let acquired = false
  try {
    if (typeof file !== "string" || !path.isAbsolute(file) || !/\.(md|markdown)$/i.test(file)) throw new Error("Choose a .md or .markdown file.")
    source = await realpath(file)
    if (pending.has(source)) return { ok: false, error: "This Markdown file is already importing." }
    pending.add(source)
    acquired = true
    const deadline = Date.now() + 120_000
    const pandoc = await findTool("pandoc", executable)
    const engine = await findTool("xelatex", executable)
    if (!pandoc) throw new Error(missingTool("pandoc"))
    if (!engine) throw new Error(missingTool("xelatex"))
    temp = await mkdtemp(path.join(os.tmpdir(), "x-pdf-markdown-"))
    const cwd = temp
    const run = (tool: string, args: string[]): Promise<string> => runImportTool(tool, args, cwd, deadline)
    const sourceDir = path.dirname(source)
    const ast = await run(pandoc, [source, "-f", "markdown+smart", "-t", "json", `--resource-path=${sourceDir}`])
    await writeFile(path.join(temp, "puppeteer.json"), JSON.stringify(puppeteerConfig(await findBrowser(executable))))
    await writeFile(path.join(temp, "mermaid.json"), JSON.stringify({ flowchart: { htmlLabels: false } }))
    const warnings = { pictures: 0, mermaid: 0, noMermaid: false }
    const prepared = await prepareMedia(ast, { sourceDir, roots: pictureRoots(sourceDir, os.homedir()), temp, run, warnings,
      mmdc: await findTool("mmdc", executable), rsvg: await findTool("rsvg-convert", executable), sips: await findTool("sips", executable) })
    const input = path.join(temp, "input.json")
    const output = path.join(temp, "output.pdf")
    const lua = path.join(temp, "style.lua")
    const header = path.join(temp, "header.tex")
    await writeFile(input, prepared)
    await writeFile(lua, filter)
    await writeFile(header, MARKDOWN_HEADER)
    await run(pandoc, pandocArgs(input, output, sourceDir, engine, lua, header))
    return { ok: true, name: path.basename(file).replace(/\.(md|markdown)$/i, ".pdf"), bytes: new Uint8Array(await readFile(output)), note: warningText(warnings) }
  } catch (error) {
    return { ok: false, error: `Markdown import failed\n${cutError(error instanceof Error ? error.message : String(error))}` }
  } finally {
    if (temp) await rm(temp, { recursive: true, force: true })
    if (acquired) pending.delete(source)
  }
}
