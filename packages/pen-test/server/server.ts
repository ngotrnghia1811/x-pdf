// The pen test server. Start it with `pnpm pen-test`.
//
// - HTTPS on port 17026: the pen test page (the build output in dist) and
//   POST /api/log, which saves the log of a device in pen-test-logs.
// - HTTP on port 17025: the setup page with the CA file for an iPad.
//
// No framework: the server has two routes and a static folder.

import { randomUUID } from "node:crypto"
import { createReadStream, existsSync, mkdirSync, statSync } from "node:fs"
import { rename, unlink, writeFile } from "node:fs/promises"
import http from "node:http"
import https from "node:https"
import type { IncomingMessage, ServerResponse } from "node:http"
import path from "node:path"
import { CA_CONTENT_TYPE, CA_DER_PATH, CA_PEM_PATH, setupPageHtml } from "../../hub/src/setup-page"
import { caDer, caSummary, certProblems, readTls } from "../../hub/src/tls"
import { DIST_DIR, HTTPS_PORT, HTTP_PORT, HUB_HOST, LOG_DIR, MAX_LOG_BYTES, certNames, lanIpv4 } from "./config"

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  // pdf.js loads its worker as a module. The browser needs a JavaScript type.
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".pdf": "application/pdf",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".map": "application/json; charset=utf-8",
  ".wasm": "application/wasm",
}

function sendText(res: ServerResponse, status: number, body: string, type = "text/plain; charset=utf-8"): void {
  res.writeHead(status, { "content-type": type, "cache-control": "no-store" })
  res.end(body)
}

// ---- Static files -------------------------------------------------------------

function serveStatic(req: IncomingMessage, res: ServerResponse): void {
  if (req.method !== "GET" && req.method !== "HEAD") return sendText(res, 405, "Method not allowed")
  let pathname: string
  try {
    pathname = decodeURIComponent(new URL(req.url ?? "/", "https://x").pathname)
  } catch {
    return sendText(res, 400, "Bad request")
  }
  const file = path.join(DIST_DIR, pathname === "/" ? "index.html" : pathname)
  // A path with ".." must not leave the dist folder.
  if (file !== DIST_DIR && !file.startsWith(DIST_DIR + path.sep)) return sendText(res, 403, "Forbidden")
  if (!existsSync(file) || !statSync(file).isFile()) return sendText(res, 404, "Not found")
  res.writeHead(200, {
    "content-type": CONTENT_TYPES[path.extname(file).toLowerCase()] ?? "application/octet-stream",
    "content-length": statSync(file).size,
    // The iPad must load a new build at once.
    "cache-control": "no-store",
  })
  if (req.method === "HEAD") return void res.end()
  createReadStream(file).pipe(res)
}

// ---- Log upload ---------------------------------------------------------------

// One session sends many times and gets one file. The map is in memory: after a
// restart of the server, a session that sends again gets a new file.
const sessionFiles = new Map<string, { stamp: string; label: string; file: string }>()

function safeLabel(label: unknown): string {
  const text = typeof label === "string" ? label.trim().replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 30) : ""
  return text === "" ? "unnamed" : text
}

async function readBody(req: IncomingMessage): Promise<Buffer | null> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += (chunk as Buffer).length
    if (size > MAX_LOG_BYTES) return null
    chunks.push(chunk as Buffer)
  }
  return Buffer.concat(chunks)
}

async function handleLog(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const body = await readBody(req)
  if (body === null) {
    res.writeHead(413, { "content-type": "text/plain", connection: "close" })
    res.end("The log is too big (limit 5 MB).")
    return
  }
  let log: { sessionId?: unknown; deviceLabel?: unknown; version?: unknown }
  try {
    log = JSON.parse(body.toString("utf-8"))
  } catch {
    return sendText(res, 400, "The body is not JSON.")
  }
  if (typeof log !== "object" || log === null || typeof log.sessionId !== "string" || !/^[A-Za-z0-9-]{6,80}$/.test(log.sessionId) || log.version !== 1) {
    return sendText(res, 400, "The log has no valid sessionId or version.")
  }
  const label = safeLabel(log.deviceLabel)
  const known = sessionFiles.get(log.sessionId)
  const stamp = known?.stamp ?? new Date().toISOString().replace(/[:.]/g, "-")
  const file = `${stamp}-${label}.json`
  mkdirSync(LOG_DIR, { recursive: true })
  // Write to a temporary file first, so a reader never sees half a file.
  const temporary = path.join(LOG_DIR, `.${file}.${randomUUID()}.tmp`)
  await writeFile(temporary, body)
  await rename(temporary, path.join(LOG_DIR, file))
  // The user renamed the device: remove the file with the old name.
  if (known && known.file !== file) await unlink(path.join(LOG_DIR, known.file)).catch(() => undefined)
  sessionFiles.set(log.sessionId, { stamp, label, file })
  res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" })
  res.end(JSON.stringify({ ok: true, file, bytes: body.length }))
}

function onHttps(req: IncomingMessage, res: ServerResponse): void {
  const pathname = new URL(req.url ?? "/", "https://x").pathname
  if (pathname === "/api/log") {
    if (req.method !== "POST") return sendText(res, 405, "Use POST")
    handleLog(req, res).catch((error: unknown) => {
      console.error(`Could not save a log: ${error instanceof Error ? error.message : String(error)}`)
      if (!res.headersSent) sendText(res, 500, "Could not save the log.")
    })
    return
  }
  serveStatic(req, res)
}

// ---- Start ----------------------------------------------------------------------

function listen(server: http.Server | https.Server, port: number): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once("error", (error: NodeJS.ErrnoException) => {
      reject(new Error(error.code === "EADDRINUSE" ? `Port ${port} is in use. Stop the other program, or the other pen test server.` : error.message))
    })
    server.listen(port, "0.0.0.0", () => resolve())
  })
}

async function main(): Promise<void> {
  const tls = readTls()
  if (!tls) throw new Error("No certificate in .tls. Run: pnpm cert")
  const problems = certProblems(tls, certNames())
  if (problems.length > 0) console.warn(`Warning: the certificate does not fit this Mac (${problems.join("; ")}). Run: pnpm cert`)
  if (!existsSync(path.join(DIST_DIR, "index.html"))) throw new Error("No build in packages/pen-test/dist. Run: pnpm build")

  const ca = caSummary(tls.ca)
  const ip = lanIpv4()
  const httpsUrls = [`https://${HUB_HOST}:${HTTPS_PORT}/`, ...(ip ? [`https://${ip}:${HTTPS_PORT}/`] : [])]
  const setupUrls = [`http://${HUB_HOST}:${HTTP_PORT}/`, ...(ip ? [`http://${ip}:${HTTP_PORT}/`] : [])]

  const httpsServer = https.createServer({ cert: tls.cert, key: tls.key }, onHttps)
  const httpServer = http.createServer((req, res) => {
    const pathname = new URL(req.url ?? "/", "http://x").pathname
    if (req.method !== "GET" && req.method !== "HEAD") return sendText(res, 405, "Method not allowed")
    if (pathname === "/") return sendText(res, 200, setupPageHtml({ pageName: "the pen test page", title: "x-pdf pen test", httpsUrls, caCommonName: ca.commonName, caFingerprint: ca.fingerprint }), "text/html; charset=utf-8")
    if (pathname === CA_PEM_PATH) return sendText(res, 200, tls.ca, CA_CONTENT_TYPE)
    if (pathname === CA_DER_PATH) {
      res.writeHead(200, { "content-type": CA_CONTENT_TYPE, "cache-control": "no-store" })
      return void res.end(caDer(tls.ca))
    }
    sendText(res, 404, "Not found")
  })

  await listen(httpsServer, HTTPS_PORT)
  await listen(httpServer, HTTP_PORT)

  console.log("x-pdf pen test server is running.")
  console.log("Pen test page (HTTPS):")
  for (const url of httpsUrls) console.log(`  ${url}`)
  console.log("Setup page with the certificate (HTTP):")
  for (const url of setupUrls) console.log(`  ${url}`)
  console.log(`Logs go to ${LOG_DIR}`)
  console.log("Read them with: pnpm pen-test:report")
  console.log("Stop the server with Ctrl+C.")
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
})
