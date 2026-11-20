import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import type { Plugin } from "vite"
import { defineConfig } from "vitest/config"
import { iconPng } from "./build/icon-png.ts"
import { RUNTIME_FONTS, serviceWorkerSource } from "./build/service-worker-source.ts"

const HERE = path.dirname(fileURLToPath(import.meta.url))
const PDFJS_DIR = path.join(HERE, "node_modules", "pdfjs-dist")
// WHY a copy: Excalidraw loads its fonts from EXCALIDRAW_ASSET_PATH. The page
// sets that to /excalidraw-assets/, so no font comes from a network host, and
// diagrams work offline (Q-A 2:1.5 line 10).
const EXCALIDRAW_FONTS = path.join(HERE, "node_modules", "@excalidraw", "excalidraw", "dist", "prod", "fonts")

function* filesUnder(dir: string, prefix = ""): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) yield* filesUnder(path.join(dir, entry.name), `${prefix}${entry.name}/`)
    else yield `${prefix}${entry.name}`
  }
}

// WHY these pdf.js folders: some PDFs need them (fonts that the PDF does not
// hold, Asian text, JPEG 2000 and JBIG2 images, color profiles). They go into
// the app shell, so such a PDF also opens offline. QuickJS runs the scripts
// of PDF forms, which x-pdf turns off, so it stays out.
const PDFJS_FOLDERS = ["cmaps", "standard_fonts", "wasm", "iccs"]

const MANIFEST = {
  name: "x-pdf",
  short_name: "x-pdf",
  start_url: "/",
  scope: "/",
  display: "standalone",
  background_color: "#f2f2f4",
  theme_color: "#1f3a6e",
  icons: [
    { src: "/icon-180.png", sizes: "180x180", type: "image/png" },
    { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
  ],
}

// Adds the icon, the manifest and the pdf.js files to the build, and writes
// the service worker with the list of every file of the build.
function appShell(): Plugin {
  return {
    name: "x-pdf-app-shell",
    apply: "build",
    // WHY post: the HTML plugin of Vite must add index.html to the bundle first.
    enforce: "post",
    generateBundle(_options, bundle) {
      const emitted: string[] = []
      const emit = (fileName: string, source: string | Uint8Array): void => {
        this.emitFile({ type: "asset", fileName, source })
        emitted.push(fileName)
      }
      emit("icon-180.png", iconPng(180))
      emit("icon-512.png", iconPng(512))
      emit("manifest.webmanifest", JSON.stringify(MANIFEST, null, 2))
      for (const folder of PDFJS_FOLDERS) {
        for (const name of readdirSync(path.join(PDFJS_DIR, folder))) {
          if (name.startsWith("quickjs") || name.startsWith("LICENSE")) continue
          emit(`pdfjs/${folder}/${name}`, readFileSync(path.join(PDFJS_DIR, folder, name)))
        }
      }
      for (const name of filesUnder(EXCALIDRAW_FONTS)) emit(`excalidraw-assets/fonts/${name}`, readFileSync(path.join(EXCALIDRAW_FONTS, name)))
      const names = [...new Set([...Object.keys(bundle), ...emitted])].sort()
      const hash = createHash("sha256")
      for (const name of names) {
        hash.update(name)
        const item = bundle[name]
        if (!item) continue
        hash.update(item.type === "chunk" ? item.code : typeof item.source === "string" ? item.source : Buffer.from(item.source))
      }
      const buildId = hash.digest("hex").slice(0, 16)
      const files = names.filter((name) => !name.endsWith(".map") && !`/${name}`.startsWith(RUNTIME_FONTS)).map((name) => `/${name}`)
      this.emitFile({ type: "asset", fileName: "service-worker.js", source: serviceWorkerSource(buildId, files) })
    },
  }
}

// The commit of the build, for Settings, About. "with changes" when the
// working tree has changes that are not committed.
function buildCommit(): string {
  try {
    const git = (...args: string[]): string => execFileSync("git", args, { cwd: HERE, encoding: "utf8" }).trim()
    const head = git("rev-parse", "--short", "HEAD")
    return git("status", "--porcelain") === "" ? head : `${head} with changes`
  } catch {
    return "unknown"
  }
}

const PACKAGE = JSON.parse(readFileSync(path.join(HERE, "package.json"), "utf8")) as { version: string }

export default defineConfig({
  plugins: [appShell()],
  define: {
    __X_PDF_VERSION__: JSON.stringify(PACKAGE.version),
    __X_PDF_COMMIT__: JSON.stringify(buildCommit()),
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    // pdf.js is large. The iPads load it once and keep it in the app shell.
    chunkSizeWarningLimit: 2000,
  },
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
  },
})
