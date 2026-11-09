import path from "node:path"

export const TOOL_DIRS = ["/opt/homebrew/bin", "/usr/local/bin", "/Library/TeX/texbin", "/usr/bin"] as const

export async function findTool(name: string, executable: (file: string) => Promise<boolean>): Promise<string | null> {
  for (const dir of TOOL_DIRS) {
    const file = path.join(dir, name)
    if (await executable(file)) return file
  }
  return null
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

export interface ImportWarnings { pictures: number; mermaid: number; noMermaid: boolean }
export function warningText(warnings: ImportWarnings): string {
  return [
    warnings.pictures ? `${warnings.pictures} missing or unreadable picture${warnings.pictures === 1 ? "" : "s"}. Alt text kept.` : "",
    warnings.noMermaid ? "mmdc is missing. Mermaid blocks kept as code. Install it with: npm install -g @mermaid-js/mermaid-cli." : "",
    warnings.mermaid ? `${warnings.mermaid} Mermaid diagram${warnings.mermaid === 1 ? "" : "s"} failed. Code kept.` : "",
  ].filter(Boolean).join(" ")
}
