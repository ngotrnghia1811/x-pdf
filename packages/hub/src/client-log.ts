import { appendFile, mkdir, rename, stat } from "node:fs/promises"
import type { IncomingMessage, ServerResponse } from "node:http"
import path from "node:path"

// The client log: short lines that the page sends when something fails, for
// example a page that did not render. The log helps to find faults that only
// show on an iPad.
//
// WHY: the user cannot read the console of an iPad. The hub keeps the lines in
// <data folder>/logs/client.log. They hold no PDF text and no ink.
//
// - POST /log with a JSON body {"device": "...", "lines": [{"t", "kind", "text"}]}.
// - The body can hold 64 KB at most. The file rotates at 1 MB: the old file
//   becomes client.log.1 and replaces an older client.log.1.

export const MAX_LOG_BODY = 64 * 1024
export const ROTATE_BYTES = 1024 * 1024
const MAX_LINES_PER_POST = 200
const MAX_LINE_CHARS = 600

interface RawLine {
  t?: unknown
  kind?: unknown
  text?: unknown
}

function clean(value: unknown, limit: number): string {
  // WHY: one log line is one file line. A newline in the text must not fake a line.
  return String(value ?? "")
    .replace(/[\r\n\t]+/g, " ")
    .slice(0, limit)
}

// The file lines of a request body, or null when the body is not valid.
export function formatLogLines(body: unknown, receivedAt: Date): string[] | null {
  if (typeof body !== "object" || body === null) return null
  const { device, lines } = body as { device?: unknown; lines?: unknown }
  if (typeof device !== "string" || !Array.isArray(lines)) return null
  const label = clean(device, 40) || "unknown"
  const out: string[] = []
  for (const item of lines.slice(0, MAX_LINES_PER_POST) as RawLine[]) {
    if (typeof item !== "object" || item === null) continue
    const at = typeof item.t === "number" && Number.isFinite(item.t) ? new Date(item.t) : receivedAt
    const time = Number.isNaN(at.getTime()) ? receivedAt : at
    out.push(`${time.toISOString()} [${label}] ${clean(item.kind, 40)} ${clean(item.text, MAX_LINE_CHARS)}`)
  }
  return out
}

export class ClientLogFile {
  readonly file: string
  // WHY a chain: two requests at the same time must not rotate twice.
  private chain: Promise<void> = Promise.resolve()

  constructor(
    dataDir: string,
    private readonly rotateBytes = ROTATE_BYTES,
  ) {
    this.file = path.join(dataDir, "logs", "client.log")
  }

  append(lines: string[]): Promise<void> {
    const next = this.chain.then(() => this.write(lines))
    this.chain = next.catch(() => undefined)
    return next
  }

  private async write(lines: string[]): Promise<void> {
    if (lines.length === 0) return
    await mkdir(path.dirname(this.file), { recursive: true })
    const size = await stat(this.file).then(
      (info) => info.size,
      () => 0,
    )
    if (size >= this.rotateBytes) await rename(this.file, `${this.file}.1`)
    await appendFile(this.file, `${lines.join("\n")}\n`)
  }
}

function send(res: ServerResponse, status: number, message: string): void {
  res.writeHead(status, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" })
  res.end(`${message}\n`)
}

function readBody(req: IncomingMessage): Promise<string | null> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on("data", (chunk: Buffer) => {
      size += chunk.length
      if (size > MAX_LOG_BODY) {
        resolve(null)
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")))
    req.on("error", () => resolve(null))
  })
}

// Answers POST /log. The caller has done the origin check.
export async function handleLogRequest(req: IncomingMessage, res: ServerResponse, log: ClientLogFile): Promise<void> {
  if (req.method !== "POST") {
    req.resume()
    return send(res, 405, "Method not allowed")
  }
  const declared = Number(req.headers["content-length"] ?? "0")
  if (declared > MAX_LOG_BODY) {
    req.resume()
    return send(res, 413, "The log is larger than 64 KB.")
  }
  const text = await readBody(req)
  if (text === null) return send(res, 413, "The log is larger than 64 KB.")
  let body: unknown
  try {
    body = JSON.parse(text)
  } catch {
    return send(res, 400, "The body must be JSON.")
  }
  const lines = formatLogLines(body, new Date())
  if (!lines) return send(res, 400, "The body has the wrong shape.")
  try {
    await log.append(lines)
  } catch {
    return send(res, 500, "The hub could not write the log.")
  }
  res.writeHead(204, { "cache-control": "no-store" })
  res.end()
}
