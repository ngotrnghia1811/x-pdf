import { createHash } from "node:crypto"
import { existsSync, readdirSync } from "node:fs"
import { mkdtemp, rm } from "node:fs/promises"
import http from "node:http"
import type { AddressInfo } from "node:net"
import os from "node:os"
import path from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import WebSocket from "ws"
import { WebsocketProvider } from "y-websocket"
import * as Y from "yjs"
import { goneEntries, planCleanup } from "../src/cleanup"
import { hubDataDir } from "../src/data-dir"
import { APP_ORIGIN, isAllowedOrigin, isAllowedPlainOrigin } from "../src/origin-policy"
import { fileIdOfRoom, isRoomName, isSha256Name } from "../src/room-name"
import { createHub, type Hub } from "../src/sync-hub"

const FILE_ID = "0123456789abcdef0123"
const sha = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex")

describe("room names", () => {
  it("accepts the library and ink rooms only", () => {
    expect(isRoomName("library")).toBe(true)
    expect(isRoomName(`ink-${FILE_ID}`)).toBe(true)
    expect(fileIdOfRoom(`ink-${FILE_ID}`)).toBe(FILE_ID)
    for (const bad of ["", "Library", "ink-", "ink-0123", `ink-${FILE_ID}0`, `ink-${FILE_ID.toUpperCase()}`, "../library", "ink-../../etc/passwd0000"]) {
      expect(isRoomName(bad)).toBe(false)
    }
  })

  it("accepts 64 lower-case hex characters as a file name", () => {
    expect(isSha256Name("a".repeat(64))).toBe(true)
    expect(isSha256Name("a".repeat(63))).toBe(false)
    expect(isSha256Name("A".repeat(64))).toBe(false)
    expect(isSha256Name(`${"a".repeat(60)}.pdf`)).toBe(false)
  })
})

describe("origin policy", () => {
  const rule = { hosts: () => ["my-mac.local", "localhost", "127.0.0.1", "192.0.2.20"], port: 17028 }
  it("allows the page of the hub by name and by address", () => {
    expect(isAllowedOrigin("https://my-mac.local:17028", rule)).toBe(true)
    expect(isAllowedOrigin("https://192.0.2.20:17028", rule)).toBe(true)
    expect(isAllowedOrigin("https://localhost:17028", rule)).toBe(true)
    expect(isAllowedOrigin(undefined, rule)).toBe(true)
  })
  it("refuses other sites, ports and plain HTTP", () => {
    expect(isAllowedOrigin("https://evil.example:17028", rule)).toBe(false)
    expect(isAllowedOrigin("https://localhost:17018", rule)).toBe(false)
    expect(isAllowedOrigin("http://localhost:17028", rule)).toBe(false)
    expect(isAllowedOrigin("null", rule)).toBe(false)
    expect(isAllowedOrigin(APP_ORIGIN, rule)).toBe(false)
  })
})

describe("origin policy of the plain port", () => {
  it("allows the page of the Mac app and requests with no origin", () => {
    expect(isAllowedPlainOrigin(APP_ORIGIN)).toBe(true)
    expect(isAllowedPlainOrigin(undefined)).toBe(true)
  })
  it("refuses every web origin, also the hub's own HTTPS page", () => {
    for (const origin of ["http://my-mac.local:17027", "http://192.0.2.20:17027", "https://my-mac.local:17028", "http://localhost:17027", "null", "x-pdf://other", "x-pdf://app.evil", ""]) {
      expect(isAllowedPlainOrigin(origin)).toBe(false)
    }
  })
})

describe("data folder", () => {
  it("uses X_PDF_DATA_DIR, else the Application Support folder", () => {
    expect(hubDataDir({ X_PDF_DATA_DIR: "/tmp/x" })).toBe("/tmp/x")
    expect(hubDataDir({})).toBe(path.join(os.homedir(), "Library", "Application Support", "x-pdf", "hub"))
  })
})

describe("cleanup rules", () => {
  const now = 1_000_000
  const grace = 600_000
  const shaA = "a".repeat(64)
  const shaB = "b".repeat(64)
  const shaC = "c".repeat(64)
  const idA = "a".repeat(20)
  const idB = "b".repeat(20)
  const idC = "c".repeat(20)

  it("keeps the ink and the bytes of every entry, also of a trashed entry", () => {
    // The library holds trashed entries too. Only Empty Trash removes one.
    const plan = planCleanup({
      entries: new Map([[idA, [shaA]]]),
      gone: new Map(),
      rooms: [{ name: `ink-${idA}`, mtimeMs: 0 }, { name: "library", mtimeMs: 0 }],
      files: [{ sha256: shaA, mtimeMs: 0 }],
      now,
      graceMs: grace,
    })
    expect(plan).toEqual({ rooms: [], files: [] })
  })

  it("deletes the ink and the bytes of a gone entry at once", () => {
    const plan = planCleanup({
      entries: new Map([[idA, [shaA]]]),
      gone: new Map([[idB, [shaB]]]),
      rooms: [{ name: `ink-${idB}`, mtimeMs: now }],
      files: [{ sha256: shaB, mtimeMs: now }],
      now,
      graceMs: grace,
    })
    expect(plan).toEqual({ rooms: [`ink-${idB}`], files: [shaB] })
  })

  it("keeps bytes that another entry still names", () => {
    const plan = planCleanup({ entries: new Map([[idA, [shaA]]]), gone: new Map([[idB, [shaA]]]), rooms: [], files: [{ sha256: shaA, mtimeMs: now }], now, graceMs: grace })
    expect(plan.files).toEqual([])
  })

  it("deletes unknown rooms and files only after the grace", () => {
    const input = { entries: new Map<string, string[]>(), gone: new Map<string, string[]>(), now, graceMs: grace }
    const young = planCleanup({ ...input, rooms: [{ name: `ink-${idC}`, mtimeMs: now - 1000 }], files: [{ sha256: shaC, mtimeMs: now - 1000 }] })
    expect(young).toEqual({ rooms: [], files: [] })
    const old = planCleanup({ ...input, rooms: [{ name: `ink-${idC}`, mtimeMs: now - grace - 1 }], files: [{ sha256: shaC, mtimeMs: now - grace - 1 }] })
    expect(old).toEqual({ rooms: [`ink-${idC}`], files: [shaC] })
    const never = planCleanup({ ...input, graceMs: Number.POSITIVE_INFINITY, rooms: [{ name: `ink-${idC}`, mtimeMs: 0 }], files: [{ sha256: shaC, mtimeMs: 0 }] })
    expect(never).toEqual({ rooms: [], files: [] })
  })

  it("finds the entries that left", () => {
    expect([...goneEntries(new Map([[idA, [shaA]], [idB, [shaB]]]), new Map([[idA, [shaA]]]))]).toEqual([[idB, [shaB]]])
  })

  it("keeps the bytes that an entry names as a source, also after the source entry is gone", () => {
    // The entry A uses pages of the PDF with bytes shaB. The entry B left the library.
    const plan = planCleanup({
      entries: new Map([[idA, [shaA, shaB]]]),
      gone: new Map([[idB, [shaB]]]),
      rooms: [{ name: `ink-${idB}`, mtimeMs: now }],
      files: [{ sha256: shaA, mtimeMs: 0 }, { sha256: shaB, mtimeMs: 0 }],
      now,
      graceMs: grace,
    })
    expect(plan).toEqual({ rooms: [`ink-${idB}`], files: [] })
  })

  it("keeps the source bytes of a trashed entry and deletes them with the last entry", () => {
    const base = { gone: new Map<string, string[]>(), rooms: [], files: [{ sha256: shaB, mtimeMs: 0 }], now, graceMs: grace }
    // A trashed entry stays in the library, so it still names its source.
    expect(planCleanup({ ...base, entries: new Map([[idA, [shaA, shaB]]]) }).files).toEqual([])
    // After Empty Trash of A, nothing names shaB. The hub deletes it at once.
    expect(planCleanup({ ...base, entries: new Map(), gone: new Map([[idA, [shaA, shaB]]]) }).files).toEqual([shaB])
  })
})

// ---- The real hub on a plain HTTP server in this process ----

interface Running {
  hub: Hub
  server: http.Server
  port: number
  dir: string
}

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  while (cleanups.length > 0) await (cleanups.pop() as () => Promise<void>)()
})

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "x-pdf-hub-test-"))
  cleanups.push(() => rm(dir, { recursive: true, force: true }))
  return dir
}

async function startHub(dir: string, port = 0, maxFileBytes?: number): Promise<Running> {
  const hub = await createHub({ dataDir: dir, allowOrigin: () => true, saveDelayMs: 20, unloadGraceMs: 50, log: () => undefined, ...(maxFileBytes ? { maxFileBytes } : {}) })
  const server = http.createServer((req, res) => {
    if (!hub.handleRequest(req, res)) {
      res.writeHead(404)
      res.end()
    }
  })
  hub.attach(server)
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve))
  const running = { hub, server, port: (server.address() as AddressInfo).port, dir }
  return running
}

async function stopHub(running: Running): Promise<void> {
  await running.hub.close()
  running.server.closeAllConnections()
  await new Promise<void>((resolve) => running.server.close(() => resolve()))
}

function request(port: number, method: string, pathname: string, body?: Uint8Array): Promise<{ status: number; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, method, path: pathname }, (res) => {
      const chunks: Buffer[] = []
      res.on("data", (chunk: Buffer) => chunks.push(chunk))
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks) }))
    })
    req.on("error", reject)
    req.end(body)
  })
}

function connect(port: number, room: string, doc: Y.Doc): WebsocketProvider {
  const provider = new WebsocketProvider(`ws://127.0.0.1:${port}/sync`, room, doc, { WebSocketPolyfill: WebSocket as unknown as typeof globalThis.WebSocket, disableBc: true })
  cleanups.push(async () => provider.destroy())
  return provider
}

function synced(provider: WebsocketProvider): Promise<void> {
  if (provider.synced) return Promise.resolve()
  return new Promise((resolve) => provider.once("sync", () => resolve()))
}

async function until(test: () => boolean, ms = 3000): Promise<void> {
  const end = Date.now() + ms
  while (!test()) {
    if (Date.now() > end) throw new Error("timed out")
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

describe("file routes", () => {
  it("stores bytes under their SHA-256 and sends them back", async () => {
    const running = await startHub(await tempDir())
    cleanups.push(() => stopHub(running))
    const bytes = new TextEncoder().encode("%PDF-1.7 test bytes")
    const name = sha(bytes)
    expect((await request(running.port, "HEAD", `/files/${name}`)).status).toBe(404)
    expect((await request(running.port, "PUT", `/files/${name}`, bytes)).status).toBe(201)
    expect((await request(running.port, "PUT", `/files/${name}`, bytes)).status).toBe(200)
    expect((await request(running.port, "HEAD", `/files/${name}`)).status).toBe(200)
    const got = await request(running.port, "GET", `/files/${name}`)
    expect(got.status).toBe(200)
    expect(Buffer.compare(got.body, Buffer.from(bytes))).toBe(0)
    expect(existsSync(path.join(running.dir, "files", `${name}.pdf`))).toBe(true)
  })

  it("refuses a body whose SHA-256 is not the name, and keeps no file", async () => {
    const running = await startHub(await tempDir())
    cleanups.push(() => stopHub(running))
    const name = sha(new TextEncoder().encode("other"))
    const put = await request(running.port, "PUT", `/files/${name}`, new TextEncoder().encode("not the same"))
    expect(put.status).toBe(400)
    expect(readdirSync(path.join(running.dir, "files"))).toEqual([])
  })

  it("refuses a body over the limit, and keeps no file", async () => {
    const running = await startHub(await tempDir(), 0, 1000)
    cleanups.push(() => stopHub(running))
    const bytes = new Uint8Array(5000).fill(7)
    expect((await request(running.port, "PUT", `/files/${sha(bytes)}`, bytes)).status).toBe(413)
    expect(existsSync(path.join(running.dir, "files", `${sha(bytes)}.pdf`))).toBe(false)
  })

  it("refuses a name that is not 64 hex characters", async () => {
    const running = await startHub(await tempDir())
    cleanups.push(() => stopHub(running))
    expect((await request(running.port, "GET", "/files/abc")).status).toBe(400)
    expect((await request(running.port, "GET", `/files/..%2F${"a".repeat(62)}`)).status).toBe(400)
  })

  it("keeps no file after an upload that stops in the middle", async () => {
    const running = await startHub(await tempDir())
    cleanups.push(() => stopHub(running))
    const bytes = new Uint8Array(200_000).fill(3)
    const filesDir = path.join(running.dir, "files")
    const req = http.request({ host: "127.0.0.1", port: running.port, method: "PUT", path: `/files/${sha(bytes)}`, headers: { "content-length": String(bytes.length) } })
    req.on("error", () => undefined)
    req.write(bytes.subarray(0, 50_000))
    // The hub writes the first part into a temp file. Then the upload stops.
    await until(() => existsSync(filesDir) && readdirSync(filesDir).some((name) => name.endsWith(".tmp")))
    req.destroy()
    await until(() => readdirSync(filesDir).length === 0)
    expect(readdirSync(path.join(running.dir, "files"))).toEqual([])
  })
})

describe("rooms on disk", () => {
  it("keeps every room after a hub restart", async () => {
    const dir = await tempDir()
    let running = await startHub(dir)
    const doc = new Y.Doc()
    const provider = connect(running.port, `ink-${FILE_ID}`, doc)
    await synced(provider)
    doc.getArray("page-1").push(["stroke-1"])
    await until(() => existsSync(path.join(dir, "rooms", `ink-${FILE_ID}.ybin`)))
    provider.destroy()
    const port = running.port
    await stopHub(running)

    running = await startHub(dir, port)
    cleanups.push(() => stopHub(running))
    const fresh = new Y.Doc()
    await synced(connect(running.port, `ink-${FILE_ID}`, fresh))
    expect(fresh.getArray("page-1").toArray()).toEqual(["stroke-1"])
  })

  it("closes a bad room name with 4400", async () => {
    const running = await startHub(await tempDir())
    cleanups.push(() => stopHub(running))
    const code = await new Promise<number>((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${running.port}/sync/..%2Fsecret`)
      ws.on("close", (c) => resolve(c))
    })
    expect(code).toBe(4400)
  })

  it("deletes the ink room and the bytes after Empty Trash, and keeps a trashed entry", async () => {
    const dir = await tempDir()
    const running = await startHub(dir)
    cleanups.push(() => stopHub(running))
    const bytesA = new TextEncoder().encode("pdf A")
    const bytesB = new TextEncoder().encode("pdf B")
    const idA = "a".repeat(20)
    const idB = "b".repeat(20)
    await request(running.port, "PUT", `/files/${sha(bytesA)}`, bytesA)
    await request(running.port, "PUT", `/files/${sha(bytesB)}`, bytesB)

    const library = new Y.Doc()
    await synced(connect(running.port, "library", library))
    const files = library.getMap<Y.Map<unknown>>("files")
    for (const [id, bytes] of [[idA, bytesA], [idB, bytesB]] as const) {
      const entry = new Y.Map<unknown>()
      entry.set("sha256", sha(bytes))
      entry.set("trashedAt", id === idB ? 5 : null)
      files.set(id, entry)
    }
    for (const id of [idA, idB]) {
      const ink = new Y.Doc()
      const provider = connect(running.port, `ink-${id}`, ink)
      await synced(provider)
      ink.getArray("page-1").push([`stroke of ${id}`])
      await until(() => existsSync(path.join(dir, "rooms", `ink-${id}.ybin`)))
      provider.destroy()
    }
    // A trashed entry keeps its ink and its bytes.
    await new Promise((resolve) => setTimeout(resolve, 700))
    expect(existsSync(path.join(dir, "rooms", `ink-${idB}.ybin`))).toBe(true)
    expect(existsSync(path.join(dir, "files", `${sha(bytesB)}.pdf`))).toBe(true)

    // Empty Trash removes the entry.
    files.delete(idB)
    await until(() => !existsSync(path.join(dir, "rooms", `ink-${idB}.ybin`)) && !existsSync(path.join(dir, "files", `${sha(bytesB)}.pdf`)))
    expect(existsSync(path.join(dir, "rooms", `ink-${idA}.ybin`))).toBe(true)
    expect(existsSync(path.join(dir, "files", `${sha(bytesA)}.pdf`))).toBe(true)

    // The hub refuses the deleted room, so an old copy cannot come back.
    const code = await new Promise<number>((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${running.port}/sync/ink-${idB}`)
      ws.on("close", (c) => resolve(c))
    })
    expect(code).toBe(4404)
  })

  it("keeps the bytes of a source PDF after its entry leaves the library", async () => {
    const dir = await tempDir()
    const running = await startHub(dir)
    cleanups.push(() => stopHub(running))
    const bytesA = new TextEncoder().encode("pdf with joined pages")
    const bytesB = new TextEncoder().encode("pdf that gave the pages")
    const idA = "a".repeat(20)
    const idB = "b".repeat(20)
    await request(running.port, "PUT", `/files/${sha(bytesA)}`, bytesA)
    await request(running.port, "PUT", `/files/${sha(bytesB)}`, bytesB)

    const library = new Y.Doc()
    await synced(connect(running.port, "library", library))
    const files = library.getMap<Y.Map<unknown>>("files")
    const entryA = new Y.Map<unknown>()
    entryA.set("sha256", sha(bytesA))
    entryA.set("sources", [sha(bytesB)])
    const entryB = new Y.Map<unknown>()
    entryB.set("sha256", sha(bytesB))
    files.set(idA, entryA)
    files.set(idB, entryB)
    await new Promise((resolve) => setTimeout(resolve, 700))

    // Empty Trash removes B. A still names the bytes of B as a source.
    files.delete(idB)
    await new Promise((resolve) => setTimeout(resolve, 1200))
    expect(existsSync(path.join(dir, "files", `${sha(bytesB)}.pdf`))).toBe(true)
    expect(existsSync(path.join(dir, "files", `${sha(bytesA)}.pdf`))).toBe(true)

    // When A leaves too, nothing names the bytes of B, and they go.
    files.delete(idA)
    await until(() => !existsSync(path.join(dir, "files", `${sha(bytesB)}.pdf`)) && !existsSync(path.join(dir, "files", `${sha(bytesA)}.pdf`)))
  })
})
