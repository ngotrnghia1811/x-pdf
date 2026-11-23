// The two servers of the hub: HTTPS for the iPads and plain HTTP for the
// Mac apps. `pnpm editor` and the Mac app both start the hub with this
// function. It has no Electron code.
//
// - HTTPS: the editor page, the sync socket /sync/<room>, the PDF bytes
//   /files/<sha256>, the client log /log, the visual issues /visual-issues.
// - HTTP: the setup page with the CA file for an iPad, and the same routes
//   for the page of the Mac app.
//
// WHY a plain port for the Macs: the Macs do not trust the mkcert CA, and the
// plain port needs no certificate (like x-editor desktop on port 17017).

import http from "node:http"
import https from "node:https"
import type { IncomingMessage, ServerResponse } from "node:http"
import { ClientLogFile, handleLogRequest } from "./client-log"
import { APP_ORIGIN, isAllowedOrigin, isAllowedPlainOrigin } from "./origin-policy"
import { HUB_HOST, certNames, lanIpv4 } from "./paths"
import { CA_CONTENT_TYPE, CA_DER_PATH, CA_PEM_PATH, setupPageHtml } from "./setup-page"
import { sendText, serveStatic } from "./static-files"
import { createHub, type Hub } from "./sync-hub"
import { caDer, caSummary, type TlsFiles } from "./tls"
import { handleVisualIssueRequest, isVisualIssuePath } from "./visual-issues-routes"
import { VisualIssueStore } from "./visual-issues"

export interface HubServerOptions {
  httpsPort: number
  httpPort: number
  dataDir: string
  // The editor build that the HTTPS port serves to the iPads.
  staticDir: string
  tls: TlsFiles
  log?: (line: string) => void
}

export interface HubServer {
  hub: Hub
  httpsUrls: string[]
  setupUrls: string[]
  close(): Promise<void>
}

function listen(server: http.Server | https.Server, port: number): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once("error", (error: NodeJS.ErrnoException) => {
      reject(new Error(error.code === "EADDRINUSE" ? `Port ${port} is in use. Stop the other program, or the other x-pdf server.` : error.message))
    })
    server.listen(port, "0.0.0.0", () => resolve())
  })
}

function closeServer(server: http.Server | https.Server): Promise<void> {
  return new Promise((resolve) => {
    if (!server.listening) return resolve()
    server.close(() => resolve())
    server.closeAllConnections()
  })
}

// WHY CORS headers: the page of the Mac app has the origin x-pdf://app. The
// hub is another origin, so the page can read a reply only with these
// headers. A PUT with a PDF type needs the answer to a preflight first.
function allowAppPage(req: IncomingMessage, res: ServerResponse): void {
  if (req.headers.origin !== APP_ORIGIN) return
  res.setHeader("access-control-allow-origin", APP_ORIGIN)
  res.setHeader("vary", "origin")
}

function answerPreflight(req: IncomingMessage, res: ServerResponse): void {
  req.resume()
  if (!isAllowedPlainOrigin(req.headers.origin)) return sendText(res, 403, "Forbidden\n")
  allowAppPage(req, res)
  res.setHeader("access-control-allow-methods", "GET, HEAD, PUT, POST")
  res.setHeader("access-control-allow-headers", "content-type")
  res.setHeader("access-control-max-age", "600")
  res.writeHead(204)
  res.end()
}

export async function startHubServer(options: HubServerOptions): Promise<HubServer> {
  const { tls } = options
  const ca = caSummary(tls.ca)
  const ip = lanIpv4()
  const httpsUrls = [`https://${HUB_HOST}:${options.httpsPort}/`, ...(ip ? [`https://${ip}:${options.httpsPort}/`] : [])]
  const setupUrls = [`http://${HUB_HOST}:${options.httpPort}/`, ...(ip ? [`http://${ip}:${options.httpPort}/`] : [])]
  const setupHtml = setupPageHtml({ pageName: "x-pdf", title: "x-pdf", httpsUrls, caCommonName: ca.commonName, caFingerprint: ca.fingerprint })

  // WHY a function: the Wi-Fi address of the Mac can change while it runs.
  const hosts = (): string[] => certNames().map((name) => name.toLowerCase())
  const hub = await createHub({
    dataDir: options.dataDir,
    allowOrigin: (origin) => isAllowedOrigin(origin, { hosts, port: options.httpsPort }),
    ...(options.log ? { log: options.log } : {}),
  })

  // WHY here and not in the hub: the log is no sync data. It sits in the data
  // folder next to rooms/ and files/.
  const clientLog = new ClientLogFile(options.dataDir)
  const allowHttps = (origin: string | undefined): boolean => isAllowedOrigin(origin, { hosts, port: options.httpsPort })
  const answerLog = (req: IncomingMessage, res: ServerResponse, allow: (origin: string | undefined) => boolean): void => {
    if (!allow(req.headers.origin)) {
      req.resume()
      return sendText(res, 403, "Forbidden\n")
    }
    void handleLogRequest(req, res, clientLog)
  }

  // WHY here and not in the hub: the reports are no sync data. They sit in the
  // data folder next to rooms/ and files/ (Q-A 2:10.4 line 1).
  const issues = new VisualIssueStore(options.dataDir)

  const httpsServer = https.createServer({ cert: tls.cert, key: tls.key }, (req, res) => {
    if (new URL(req.url ?? "/", "http://x").pathname === "/log") return answerLog(req, res, allowHttps)
    if (handleVisualIssueRequest(req, res, issues, allowHttps)) return
    if (!hub.handleRequest(req, res)) serveStatic(options.staticDir, req, res)
  })
  hub.attach(httpsServer)

  const httpServer = http.createServer((req, res) => {
    const pathname = new URL(req.url ?? "/", "http://x").pathname
    if (pathname === "/log") {
      if (req.method === "OPTIONS") return answerPreflight(req, res)
      allowAppPage(req, res)
      return answerLog(req, res, isAllowedPlainOrigin)
    }
    if (pathname.startsWith("/files/")) {
      if (req.method === "OPTIONS") return answerPreflight(req, res)
      allowAppPage(req, res)
      if (hub.handleRequest(req, res, isAllowedPlainOrigin)) return
    }
    if (isVisualIssuePath(pathname)) {
      if (req.method === "OPTIONS") return answerPreflight(req, res)
      allowAppPage(req, res)
      if (handleVisualIssueRequest(req, res, issues, isAllowedPlainOrigin)) return
    }
    if (req.method !== "GET" && req.method !== "HEAD") {
      req.resume()
      return sendText(res, 405, "Method not allowed")
    }
    if (pathname === "/") return sendText(res, 200, setupHtml, "text/html; charset=utf-8")
    if (pathname === CA_PEM_PATH) return sendText(res, 200, tls.ca, CA_CONTENT_TYPE)
    if (pathname === CA_DER_PATH) {
      res.writeHead(200, { "content-type": CA_CONTENT_TYPE, "cache-control": "no-store" })
      return void res.end(caDer(tls.ca))
    }
    sendText(res, 404, "Not found")
  })
  hub.attach(httpServer, isAllowedPlainOrigin)

  try {
    await listen(httpsServer, options.httpsPort)
    await listen(httpServer, options.httpPort)
  } catch (error) {
    await Promise.all([closeServer(httpsServer), closeServer(httpServer)])
    await hub.close()
    throw error
  }

  let closing: Promise<void> | null = null
  return {
    hub,
    httpsUrls,
    setupUrls,
    close() {
      // WHY: the hub writes each room 1 s after a change. A stop writes the
      // rooms that changed since then.
      closing ??= (async () => {
        await hub.close()
        await Promise.all([closeServer(httpsServer), closeServer(httpServer)])
      })()
      return closing
    },
  }
}
