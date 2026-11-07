import { readFile } from "node:fs/promises"
import path from "node:path"
import { protocol } from "electron"
import { contentType } from "../../../hub/src/static-files"

// The page of the Mac app comes from the editor build inside the app, on the
// address x-pdf://app/. WHY a custom scheme and not file://: the page uses
// absolute paths (/pdfjs/...), IndexedDB and crypto.subtle, which need a
// secure origin. WHY not the hub: the app must open with no hub (Q-A 1.6).

export const APP_SCHEME = "x-pdf"
export const APP_URL = "x-pdf://app/"

// Call before the app is ready.
export function registerAppScheme(): void {
  protocol.registerSchemesAsPrivileged([{ scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }])
}

// The page may reach only its own files and the hub.
export function contentSecurityPolicy(hubHost: string): string {
  return [
    "default-src 'self'",
    "script-src 'self' 'wasm-unsafe-eval'",
    "worker-src 'self' blob:",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src 'self' http://${hubHost} ws://${hubHost}`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ")
}

export function serveAppFiles(editorDir: string, hubHost: () => string): void {
  protocol.handle(APP_SCHEME, async (request) => {
    const url = new URL(request.url)
    if (url.host !== "app") return new Response("Not found\n", { status: 404 })
    const relative = decodeURIComponent(url.pathname) === "/" ? "index.html" : decodeURIComponent(url.pathname).replace(/^\/+/, "")
    const file = path.resolve(editorDir, relative)
    // A path with ".." must not leave the build folder.
    if (!file.startsWith(editorDir + path.sep)) return new Response("Not found\n", { status: 404 })
    try {
      const body = await readFile(file)
      const headers: Record<string, string> = { "content-type": contentType(file), "cache-control": "no-cache" }
      if (file.endsWith(".html")) headers["content-security-policy"] = contentSecurityPolicy(hubHost())
      return new Response(body, { status: 200, headers })
    } catch {
      return new Response("Not found\n", { status: 404 })
    }
  })
}
