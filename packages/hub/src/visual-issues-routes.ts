import type { IncomingMessage, ServerResponse } from "node:http"
import { checkNewReport, checkNote, type VisualIssueStore } from "./visual-issues"

// The routes of the visual issue reports, adapted from the openlab fork.
//
//   GET  /visual-issues[?status=open|resolved]   { open, resolved, reports }
//   GET  /visual-issues/<id>                     one report, or 404
//   GET  /visual-issues/<id>/picture.png         the PNG, or 404
//   POST /visual-issues                          a new report, 201 (200 for an id that exists)
//   POST /visual-issues/<id>/resolve             { note }: 200, a second resolve gives 409
//
// WHY no sign-in (Q-A 2:10.4 line 2): x-pdf has no accounts. The home LAN and
// the origin rule guard the routes, as for the PDF routes.
// WHY an Origin for each write: a web page on another site must not send
// reports. A request with no Origin passes for a read, so that curl reads.
// - A body over 6 MB gives 413. A picture over 4 MB gives 413.
// - No route deletes or reopens a report.

const ROUTE = /^\/visual-issues(?:\/([^/]+)(?:\/(picture\.png|resolve))?)?$/
// WHY 6 MB: a 4 MB picture is about 5.6 MB in base64. The rest is small.
export const MAX_BODY_BYTES = 6 * 1024 * 1024
const DRAIN_LIMIT = 64 * 1024 * 1024

export type OriginCheck = (origin: string | undefined) => boolean

export function isVisualIssuePath(pathname: string): boolean {
  return ROUTE.test(pathname)
}

function sendJson(res: ServerResponse, status: number, body: unknown, close = false): void {
  const text = JSON.stringify(body)
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": String(Buffer.byteLength(text)),
    "cache-control": "no-store",
    ...(close ? { connection: "close" } : {}),
  })
  res.end(text)
}

const fail = (res: ServerResponse, status: number, error: string, close = false): void => sendJson(res, status, { error }, close)

// The body as text, or null when it is over the limit. The rest of a too large
// body is read and dropped, so that the answer reaches the page.
function readBody(req: IncomingMessage, limit: number): Promise<string | null> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = []
    let size = 0
    let over = false
    req.on("data", (chunk: Buffer) => {
      size += chunk.length
      if (size > limit) {
        over = true
        chunks.length = 0
        return
      }
      if (!over) chunks.push(chunk)
    })
    req.on("end", () => resolve(over ? null : Buffer.concat(chunks).toString("utf8")))
    req.on("error", () => resolve(null))
    req.on("close", () => {
      if (!req.complete) resolve(null)
    })
  })
}

async function readJson(req: IncomingMessage, res: ServerResponse, limit: number): Promise<{ ok: true; body: unknown } | { ok: false }> {
  const declared = Number(req.headers["content-length"] ?? "0")
  // WHY read it to the end: an answer sent while the page still sends can reset the connection, and the
  // page then never sees the 413. A body of 64 MB or more is not read: the connection closes.
  if (declared > limit && declared >= DRAIN_LIMIT) {
    req.resume()
    fail(res, 413, "The body is larger than 6 MB. Select a smaller area.", true)
    return { ok: false }
  }
  const text = await readBody(req, limit)
  if (text === null) {
    fail(res, 413, "The body is larger than 6 MB. Select a smaller area.", true)
    return { ok: false }
  }
  if (text.trim() === "") return { ok: true, body: undefined }
  try {
    return { ok: true, body: JSON.parse(text) as unknown }
  } catch {
    fail(res, 400, "The body is not valid JSON.")
    return { ok: false }
  }
}

async function answer(req: IncomingMessage, res: ServerResponse, store: VisualIssueStore, now: () => Date): Promise<void> {
  const url = new URL(req.url ?? "/", "http://x")
  const match = ROUTE.exec(url.pathname)
  const id = match?.[1] ? decodeURIComponent(match[1]) : null
  const part = match?.[2] ?? null
  const method = req.method ?? "GET"

  if (id === null) {
    if (method === "GET") {
      const status = url.searchParams.get("status")
      if (status !== null && status !== "open" && status !== "resolved") return fail(res, 400, "The status filter is open or resolved.")
      return sendJson(res, 200, await store.list(status === "open" ? "Open" : status === "resolved" ? "Resolved" : null))
    }
    if (method === "POST") {
      const read = await readJson(req, res, MAX_BODY_BYTES)
      if (!read.ok) return
      const checked = checkNewReport(read.body, now())
      if (!checked.ok) return fail(res, checked.status, checked.error, checked.status === 413)
      const { report, created } = await store.create(checked.value)
      return sendJson(res, created ? 201 : 200, report)
    }
    req.resume()
    return fail(res, 405, "Method not allowed")
  }

  if (part === "resolve") {
    if (method !== "POST") {
      req.resume()
      return fail(res, 405, "Method not allowed")
    }
    const read = await readJson(req, res, 64 * 1024)
    if (!read.ok) return
    const note = checkNote(read.body)
    if (!note.ok) return fail(res, note.status, note.error)
    const result = await store.resolve(id, note.value, now())
    if (!result.ok) return fail(res, result.status, result.error)
    return sendJson(res, 200, result.report)
  }

  if (method !== "GET" && method !== "HEAD") {
    req.resume()
    return fail(res, 405, "Method not allowed")
  }
  if (part === "picture.png") {
    const bytes = await store.picture(id)
    if (!bytes) return fail(res, 404, "No report has this id.")
    res.writeHead(200, { "content-type": "image/png", "content-length": String(bytes.length), "cache-control": "no-store" })
    return void res.end(method === "HEAD" ? undefined : bytes)
  }
  const report = await store.read(id)
  if (!report) return fail(res, 404, "No report has this id.")
  return sendJson(res, 200, report)
}

// Answers a request on /visual-issues. Returns false for another path.
// `allow` is the origin rule of the port: HTTPS or plain.
export function handleVisualIssueRequest(req: IncomingMessage, res: ServerResponse, store: VisualIssueStore, allow: OriginCheck, now: () => Date = () => new Date()): boolean {
  if (!isVisualIssuePath(new URL(req.url ?? "/", "http://x").pathname)) return false
  const origin = req.headers.origin
  const write = req.method === "POST"
  if ((write && origin === undefined) || !allow(origin)) {
    req.resume()
    fail(res, 403, write && origin === undefined ? "A report change needs the page of the app (an Origin header)." : "Forbidden", true)
    return true
  }
  void answer(req, res, store, now).catch(() => {
    if (!res.headersSent) fail(res, 500, "The hub could not read or write the report.")
    else res.destroy()
  })
  return true
}
