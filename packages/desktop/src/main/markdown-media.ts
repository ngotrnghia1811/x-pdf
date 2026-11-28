import { access, writeFile } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { errorReason, imgTag, isNumberCaption, pictureKind, type ImportWarnings } from "./markdown-options"
import { ImportTimeout } from "./markdown-process"

type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
interface MediaOptions {
  sourceDir: string
  // The folders where a relative picture path is tried, nearest first. Default: only the folder of the .md file.
  roots?: string[]
  temp: string
  mmdc: string | null
  rsvg: string | null
  sips: string | null
  run(tool: string, args: string[]): Promise<string>
  warnings: ImportWarnings
}

async function findPicture(relative: string, roots: string[]): Promise<string> {
  for (const root of roots) {
    const candidate = path.resolve(root, relative)
    try { await access(candidate); return candidate } catch { /* try the next folder */ }
  }
  throw new Error("Picture not found")
}

// WHY: walk pandoc's AST, not Markdown with a regex. References, escaped names, and nested fences stay valid.
export async function prepareMedia(document: string, options: MediaOptions): Promise<string> {
  let serial = 0
  async function walk(value: Json): Promise<Json> {
    if (Array.isArray(value)) {
      const result: Json[] = []
      for (const part of value) result.push(await walk(part))
      return result
    }
    if (!value || typeof value !== "object") return value
    const c = value["c"]
    if (value["t"] === "CodeBlock" && Array.isArray(c)) {
      const attr = c[0]
      const classes = Array.isArray(attr) ? attr[1] : null
      if (Array.isArray(classes) && classes.includes("mermaid") && typeof c[1] === "string") {
        if (!options.mmdc) options.warnings.noMermaid = true
        else {
          const input = path.join(options.temp, `diagram-${++serial}.mmd`)
          const output = input + ".pdf"
          await writeFile(input, c[1], "utf8")
          try {
            await options.run(options.mmdc, ["-i", input, "-o", output, "--pdfFit", "-p", path.join(options.temp, "puppeteer.json"), "-c", path.join(options.temp, "mermaid.json")])
            return { t: "Para", c: [{ t: "Image", c: [["", [], []], [], [output, ""]] }] }
          } catch (error) {
            if (error instanceof ImportTimeout) throw error
            options.warnings.mermaid += 1
            options.warnings.mermaidReason ??= errorReason(error)
          }
        }
        // WHY: an unknown syntax highlighter must not hide a failed diagram's source.
        return { ...value, c: [["", [], []], c[1]] }
      }
    }
    if (value["t"] === "RawInline" && Array.isArray(c) && c[0] === "html" && typeof c[1] === "string") {
      const tag = imgTag(c[1])
      if (tag) return walk({ t: "Image", c: [["", [], []], tag.alt ? [{ t: "Str", c: tag.alt }] : [], [tag.src, ""]] })
    }
    if (value["t"] === "Image" && Array.isArray(c) && Array.isArray(c[2]) && typeof c[2][0] === "string") {
      try {
        const target = c[2][0]
        // WHY: importing a local file must not fetch private network URLs or run an SVG helper from pandoc.
        if (/^[a-z][a-z0-9+.-]*:/i.test(target) && !target.startsWith("file:")) throw new Error("Not a local picture")
        const source = target.startsWith("file:") ? fileURLToPath(target) : await findPicture(decodeURIComponent(target), options.roots ?? [options.sourceDir])
        const kind = pictureKind(source)
        let output = source
        if (kind === "svg" && options.rsvg) {
          output = path.join(options.temp, `picture-${++serial}.pdf`)
          await options.run(options.rsvg, ["--format=pdf", "--output", output, source])
        } else if (kind === "raster" && options.sips) {
          output = path.join(options.temp, `picture-${++serial}.png`)
          await options.run(options.sips, ["-s", "format", "png", source, "--out", output])
        } else if (kind !== "direct") throw new Error("Unsupported picture")
        // WHY: pandoc 2 (the my-mini has 2.18) has no Figure node. A lone picture is an Image with the title "fig:", and its alt
        // text becomes the printed caption. Drop "fig:" when the caption is only a number, so both pandoc versions print the picture alone.
        const title = c[2][1] ?? ""
        const lone = title === "fig:" && isNumberCaption(c[1])
        return { ...value, c: [c[0]!, lone ? [] : c[1]!, [output, lone ? "" : title]] }
      } catch (error) {
        if (error instanceof ImportTimeout) throw error
        options.warnings.pictures += 1
        const alt = Array.isArray(c[1]) && c[1].length ? c[1] : [{ t: "Str", c: "Picture" }]
        return { t: "Emph", c: alt }
      }
    }
    const result: { [key: string]: Json } = {}
    for (const [key, part] of Object.entries(value)) result[key] = await walk(part)
    if (result["t"] === "Figure" && Array.isArray(result["c"])) {
      const blocks = result["c"][2]
      // WHY: an empty caption still prints the label "Figure 2:". A Div prints the picture alone.
      if (Array.isArray(blocks) && isNumberCaption(result["c"][1])) return { t: "Div", c: [["", [], []], blocks] }
      const hasImage = (part: Json): boolean => Array.isArray(part) ? part.some(hasImage)
        : !!part && typeof part === "object" && (part["t"] === "Image" || Object.values(part).some(hasImage))
      // WHY: after a missing picture becomes alt text, its figure caption would repeat that text.
      if (Array.isArray(blocks) && !hasImage(blocks)) return { t: "Div", c: [["", [], []], blocks] }
    }
    return result
  }
  // WHY: sequential traversal bounds child processes. A file with many diagrams must not launch many Chromes.
  return JSON.stringify(await walk(JSON.parse(document) as Json))
}
