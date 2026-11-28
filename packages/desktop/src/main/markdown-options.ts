import path from "node:path"

export const TOOL_DIRS = ["/opt/homebrew/bin", "/usr/local/bin", "/Library/TeX/texbin", "/usr/bin"] as const

export async function findTool(name: string, executable: (file: string) => Promise<boolean>): Promise<string | null> {
  for (const dir of TOOL_DIRS) {
    const file = path.join(dir, name)
    if (await executable(file)) return file
  }
  return null
}

// WHY: mmdc starts headless Chrome through puppeteer. Puppeteer wants its own Chrome download in ~/.cache/puppeteer, and a new
// mmdc asks for a newer version than the cache holds (or the cache was cleared). Then every Mermaid block failed. The browser
// that is already installed works, so the import points puppeteer at it first. Arc is left out: it is not a clean headless Chromium.
export const BROWSER_PATHS = [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
  "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
] as const

export async function findBrowser(executable: (file: string) => Promise<boolean>): Promise<string | null> {
  for (const file of BROWSER_PATHS) if (await executable(file)) return file
  return null
}

export function puppeteerConfig(browser: string | null): { headless: boolean; args: string[]; executablePath?: string } {
  return { headless: true, args: ["--no-first-run", "--no-default-browser-check"], ...(browser ? { executablePath: browser } : {}) }
}

// The first useful line of a tool error, for the result message. mmdc prints "Generating single mermaid chart" first.
export function errorReason(error: unknown): string {
  const lines = (error instanceof Error ? error.message : String(error)).split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !/^generating /i.test(line))
  const line = lines[0] ?? ""
  return line.length > 140 ? `${line.slice(0, 140)}…` : line
}

export function missingTool(name: "pandoc" | "xelatex"): string {
  return name === "pandoc" ? "pandoc is missing. Install it with: brew install pandoc." : "xelatex is missing. Install MacTeX with: brew install --cask mactex-no-gui."
}

export function cutError(text: string): string {
  return text.trim().split(/\r?\n/).slice(0, 8).map((line) => line.length > 240 ? `${line.slice(0, 240)}…` : line).join("\n")
}

export type PictureKind = "direct" | "svg" | "raster" | "alt"
export function pictureKind(file: string): PictureKind {
  const ext = path.extname(file).toLowerCase()
  if ([".png", ".jpg", ".jpeg", ".pdf"].includes(ext)) return "direct"
  if (ext === ".svg") return "svg"
  if ([".webp", ".gif"].includes(ext)) return "raster"
  return "alt"
}

// WHY: x-editor finds a picture next to the .md file, then at the top of its sync folder (unit 35D). x-pdf does not know
// that folder. So it tries the folder of the .md file, then up to 4 parent folders, nearest first. It never reaches the
// home folder or the filesystem root.
export function pictureRoots(sourceDir: string, home: string): string[] {
  const roots = [sourceDir]
  let dir = sourceDir
  for (let level = 0; level < 4; level++) {
    const parent = path.dirname(dir)
    if (parent === dir || parent === home || parent === path.parse(parent).root) break
    roots.push(parent)
    dir = parent
  }
  return roots
}

// WHY: pandoc keeps a raw `<img>` tag as HTML, and the PDF writer drops it. x-editor writes `<img src alt width>` for a resized
// picture. The import turns the tag into a normal picture. It ignores the width, so the picture fits the page like the others.
export function imgTag(html: string): { src: string; alt: string } | null {
  const tag = /^<img\s([^>]*?)\/?>$/i.exec(html.trim())
  if (!tag) return null
  const read = (name: string): string | null => {
    const found = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i").exec(tag[1]!)
    return found ? (found[1] ?? found[2] ?? "").replace(/&amp;/g, "&") : null
  }
  const src = read("src")
  return src ? { src, alt: read("alt") ?? "" } : null
}

// WHY: a post of x-editor writes a picture as `![1.00](blog-figures/a.png)`. Pandoc turns that alt text into the caption
// "Figure 1: 1.00". A caption of only a number says nothing, so the import drops it. A real caption stays.
export function isNumberCaption(caption: unknown): boolean {
  const words: string[] = []
  const collect = (value: unknown): void => {
    if (Array.isArray(value)) value.forEach(collect)
    else if (value && typeof value === "object") {
      const node = value as { t?: unknown; c?: unknown }
      if (node.t === "Str" && typeof node.c === "string") words.push(node.c)
      else if (node.t === "Space") words.push(" ")
      else collect(node.c)
    }
  }
  collect(caption)
  return /^\d+(?:[.,]\d+)?$/.test(words.join("").trim())
}

export function pandocArgs(input: string, output: string, sourceDir: string, engine: string, filter: string, header: string): string[] {
  const variables = [
    "papersize=letter", "geometry:left=2.4cm", "geometry:right=2.4cm", "geometry:top=1.2cm", "geometry:bottom=1.2cm",
    "documentclass=extarticle", "fontsize=8pt", "mainfont=Arial Unicode MS", "monofont=Menlo", "monofontoptions=Renderer=OpenType",
    "mainfontoptions=BoldFont=Arial Unicode MS", "mainfontoptions=BoldFeatures={FakeBold=2}",
    "mainfontoptions=ItalicFont=Arial Unicode MS", "mainfontoptions=ItalicFeatures={FakeSlant=0.2}",
    "mainfontoptions=BoldItalicFont=Arial Unicode MS", "mainfontoptions=BoldItalicFeatures={FakeBold=2,FakeSlant=0.2}",
  ]
  return [input, "-o", output, "-f", "json", `--pdf-engine=${engine}`, `--resource-path=${sourceDir}`,
    ...variables.flatMap((value) => ["-V", value]), `--include-in-header=${header}`, "--highlight-style=kate", `--lua-filter=${filter}`, "--wrap=none"]
}

export interface ImportWarnings { pictures: number; mermaid: number; noMermaid: boolean; mermaidReason?: string }
export function warningText(warnings: ImportWarnings): string {
  return [
    warnings.pictures ? `${warnings.pictures} missing or unreadable picture${warnings.pictures === 1 ? "" : "s"}. Alt text kept.` : "",
    warnings.noMermaid ? "mmdc is missing. Mermaid blocks kept as code. Install it with: npm install -g @mermaid-js/mermaid-cli." : "",
    warnings.mermaid ? `${warnings.mermaid} Mermaid diagram${warnings.mermaid === 1 ? "" : "s"} failed. Code kept.${warnings.mermaidReason ? ` Reason: ${warnings.mermaidReason}` : ""}` : "",
  ].filter(Boolean).join(" ")
}
