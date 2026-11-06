// The editor server and the sync hub. Start it with `pnpm editor`.
//
// - HTTPS on port 17028: the editor page (the build in packages/editor/dist),
//   the sync socket /sync/<room>, and the PDF bytes /files/<sha256>.
// - HTTP on port 17027: the setup page with the CA file for an iPad.
//
// WHY the hub in sync-hub.ts: unit 1.3 starts the same hub from the Electron
// app. This file only adds the ports, the certificate and the page.

import { existsSync } from "node:fs"
import http from "node:http"
import https from "node:https"
import path from "node:path"
import { EDITOR_DIST_DIR, serverPorts } from "./config"
import { hubDataDir } from "./data-dir"
import { isAllowedOrigin } from "./origin-policy"
import { HUB_HOST, certNames, lanIpv4 } from "./paths"
import { CA_CONTENT_TYPE, CA_DER_PATH, CA_PEM_PATH, setupPageHtml } from "./setup-page"
import { sendText, serveStatic } from "./static-files"
import { createHub } from "./sync-hub"
import { caDer, caSummary, certProblems, readTls } from "./tls"

function listen(server: http.Server | https.Server, port: number): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once("error", (error: NodeJS.ErrnoException) => {
      reject(new Error(error.code === "EADDRINUSE" ? `Port ${port} is in use. Stop the other program, or the other x-pdf server.` : error.message))
    })
    server.listen(port, "0.0.0.0", () => resolve())
  })
}

async function main(): Promise<void> {
  const ports = serverPorts()
  const tls = readTls()
  if (!tls) throw new Error("No certificate in .tls. Run: pnpm cert")
  const problems = certProblems(tls, certNames())
  if (problems.length > 0) console.warn(`Warning: the certificate does not fit this Mac (${problems.join("; ")}). Run: pnpm cert`)
  if (!existsSync(path.join(EDITOR_DIST_DIR, "index.html"))) throw new Error("No build in packages/editor/dist. Run: pnpm --filter @x-pdf/editor build")

  const ca = caSummary(tls.ca)
  const ip = lanIpv4()
  const httpsUrls = [`https://${HUB_HOST}:${ports.https}/`, ...(ip ? [`https://${ip}:${ports.https}/`] : [])]
  const setupUrls = [`http://${HUB_HOST}:${ports.http}/`, ...(ip ? [`http://${ip}:${ports.http}/`] : [])]
  const setupHtml = setupPageHtml({ pageName: "x-pdf", title: "x-pdf", httpsUrls, caCommonName: ca.commonName, caFingerprint: ca.fingerprint })

  const dataDir = hubDataDir()
  // WHY a function: the Wi-Fi address of the Mac can change while it runs.
  const hosts = (): string[] => certNames().map((name) => name.toLowerCase())
  const hub = await createHub({ dataDir, allowOrigin: (origin) => isAllowedOrigin(origin, { hosts, port: ports.https }) })
  const httpsServer = https.createServer({ cert: tls.cert, key: tls.key }, (req, res) => {
    if (!hub.handleRequest(req, res)) serveStatic(EDITOR_DIST_DIR, req, res)
  })
  hub.attach(httpsServer)
  const httpServer = http.createServer((req, res) => {
    const pathname = new URL(req.url ?? "/", "http://x").pathname
    if (req.method !== "GET" && req.method !== "HEAD") return sendText(res, 405, "Method not allowed")
    if (pathname === "/") return sendText(res, 200, setupHtml, "text/html; charset=utf-8")
    if (pathname === CA_PEM_PATH) return sendText(res, 200, tls.ca, CA_CONTENT_TYPE)
    if (pathname === CA_DER_PATH) {
      res.writeHead(200, { "content-type": CA_CONTENT_TYPE, "cache-control": "no-store" })
      return void res.end(caDer(tls.ca))
    }
    sendText(res, 404, "Not found")
  })

  await listen(httpsServer, ports.https)
  await listen(httpServer, ports.http)

  console.log("x-pdf editor server is running.")
  console.log("Editor (HTTPS):")
  for (const url of httpsUrls) console.log(`  ${url}`)
  console.log("Setup page with the certificate (HTTP):")
  for (const url of setupUrls) console.log(`  ${url}`)
  console.log(`Hub data folder: ${dataDir}`)
  console.log("Stop the server with Ctrl+C.")

  // WHY: the hub writes each room 1 s after a change. A stop writes the
  // rooms that changed since then.
  let stopping = false
  const stop = (): void => {
    if (stopping) return
    stopping = true
    httpsServer.close()
    httpServer.close()
    void hub.close().finally(() => process.exit(0))
  }
  process.on("SIGINT", stop)
  process.on("SIGTERM", stop)
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
})
