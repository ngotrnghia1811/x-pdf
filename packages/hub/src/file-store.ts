import { createHash, randomBytes } from "node:crypto"
import { createReadStream, createWriteStream } from "node:fs"
import { mkdir, readdir, rename, rm, stat } from "node:fs/promises"
import type { IncomingMessage, ServerResponse } from "node:http"
import path from "node:path"
import { isSha256Name } from "./room-name"

// The PDF bytes on the hub: <data folder>/files/<sha256>.pdf.
//
// WHY outside Yjs (Q-A 2.4): PDF files are large, and a Yjs document never
// shrinks. The name is the SHA-256 of the bytes, so the bytes never change.
//
// - GET /files/<sha256> sends the bytes. HEAD tells whether the hub has them.
// - PUT /files/<sha256> stores the bytes, only when their SHA-256 is the name.

export const MAX_FILE_BYTES = 512 * 1024 * 1024
const FILE_PATH = /^\/files\/([^/]+)$/

export interface StoredFile {
  sha256: string
  mtimeMs: number
}

export type PutResult = { ok: true; created: boolean } | { ok: false; status: number; message: string }

function send(res: ServerResponse, status: number, message: string): void {
  res.writeHead(status, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" })
  res.end(`${message}\n`)
}

export class FileStore {
  readonly dir: string
  private readonly maxBytes: number
  // WHY: a delete must not remove a file that a PUT renames into place now.
  private readonly busy = new Set<string>()

  constructor(dataDir: string, maxBytes = MAX_FILE_BYTES) {
    this.dir = path.join(dataDir, "files")
    this.maxBytes = maxBytes
  }

  filePath(sha256: string): string {
    // WHY .pdf: the hub stores bytes. The suffix stays for historical files.
    return path.join(this.dir, `${sha256}.pdf`)
  }

  async has(sha256: string): Promise<boolean> {
    try {
      return (await stat(this.filePath(sha256))).isFile()
    } catch {
      return false
    }
  }

  // Stores the body of `req` under `sha256`. The body goes to a temp file
  // first, so a cut upload never leaves a broken file under the real name.
  async put(sha256: string, req: IncomingMessage): Promise<PutResult> {
    if (!isSha256Name(sha256)) return { ok: false, status: 400, message: "The name must be 64 hex characters." }
    const declared = Number(req.headers["content-length"] ?? "0")
    if (declared > this.maxBytes) return { ok: false, status: 413, message: "The file is larger than 512 MB." }
    if (await this.has(sha256)) {
      req.resume()
      return { ok: true, created: false }
    }
    await mkdir(this.dir, { recursive: true })
    const temp = path.join(this.dir, `.${sha256}.${randomBytes(6).toString("hex")}.tmp`)
    const hash = createHash("sha256")
    const out = createWriteStream(temp)
    let size = 0
    const outcome = await new Promise<"done" | "too-large" | "cut">((resolve) => {
      let settled = false
      const finish = (value: "done" | "too-large" | "cut"): void => {
        if (settled) return
        settled = true
        resolve(value)
      }
      req.on("data", (chunk: Buffer) => {
        size += chunk.length
        if (size > this.maxBytes) {
          req.pause()
          finish("too-large")
          return
        }
        hash.update(chunk)
        if (!out.write(chunk)) {
          req.pause()
          out.once("drain", () => req.resume())
        }
      })
      req.on("end", () => out.end(() => finish("done")))
      req.on("aborted", () => finish("cut"))
      req.on("error", () => finish("cut"))
      req.on("close", () => {
        if (!req.complete) finish("cut")
      })
      out.on("error", () => finish("cut"))
    })
    if (outcome !== "done") {
      out.destroy()
      await rm(temp, { force: true })
      if (outcome === "too-large") return { ok: false, status: 413, message: "The file is larger than 512 MB." }
      return { ok: false, status: 400, message: "The upload stopped before its end." }
    }
    if (hash.digest("hex") !== sha256) {
      await rm(temp, { force: true })
      return { ok: false, status: 400, message: "The SHA-256 of the body is not the name." }
    }
    this.busy.add(sha256)
    try {
      await rename(temp, this.filePath(sha256))
    } finally {
      this.busy.delete(sha256)
    }
    return { ok: true, created: true }
  }

  async remove(sha256: string): Promise<void> {
    if (!isSha256Name(sha256) || this.busy.has(sha256)) return
    await rm(this.filePath(sha256), { force: true })
  }

  async list(): Promise<StoredFile[]> {
    let names: string[]
    try {
      names = await readdir(this.dir)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return []
      throw error
    }
    const files: StoredFile[] = []
    for (const name of names) {
      const sha256 = name.endsWith(".pdf") ? name.slice(0, -4) : ""
      if (!isSha256Name(sha256)) continue
      try {
        files.push({ sha256, mtimeMs: (await stat(path.join(this.dir, name))).mtimeMs })
      } catch {
        // WHY: a delete can remove the file between the list and the stat.
      }
    }
    return files
  }

  // Answers a request on /files/<sha256>. Returns false for another path.
  // `stored` runs after a PUT that added a file.
  handle(req: IncomingMessage, res: ServerResponse, stored: (sha256: string) => void): boolean {
    const match = FILE_PATH.exec(new URL(req.url ?? "/", "http://x").pathname)
    if (!match) return false
    const sha256 = match[1] ?? ""
    void this.answer(sha256, req, res, stored).catch(() => {
      if (!res.headersSent) send(res, 500, "The hub could not read or write the file.")
      else res.destroy()
    })
    return true
  }

  private async answer(sha256: string, req: IncomingMessage, res: ServerResponse, stored: (sha256: string) => void): Promise<void> {
    if (!isSha256Name(sha256)) {
      req.resume()
      return send(res, 400, "The name must be 64 hex characters.")
    }
    if (req.method === "PUT") {
      const result = await this.put(sha256, req)
      if (!result.ok) {
        // WHY close: the rest of a refused body must not keep the socket busy.
        res.setHeader("connection", "close")
        return send(res, result.status, result.message)
      }
      if (result.created) stored(sha256)
      return send(res, result.created ? 201 : 200, "Stored.")
    }
    if (req.method !== "GET" && req.method !== "HEAD") return send(res, 405, "Method not allowed")
    let size: number
    try {
      size = (await stat(this.filePath(sha256))).size
    } catch {
      return send(res, 404, "The hub does not have this file.")
    }
    res.writeHead(200, { "content-type": "application/pdf", "content-length": String(size), "cache-control": "no-store" })
    if (req.method === "HEAD") return void res.end()
    const stream = createReadStream(this.filePath(sha256))
    stream.on("error", () => res.destroy())
    stream.pipe(res)
  }
}
