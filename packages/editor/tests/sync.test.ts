import { mkdtemp, rm } from "node:fs/promises"
import http from "node:http"
import type { AddressInfo } from "node:net"
import os from "node:os"
import path from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import WebSocket from "ws"
import * as Y from "yjs"
import { createHub, type Hub } from "../../hub/src/sync-hub"
import { InkDoc, pageKey } from "../src/ink/ink-doc"
import { makeStroke } from "../src/ink/stroke-model"
import { Library } from "../src/library/library-model"
import { RoomLink } from "../src/sync/room-link"

// Two devices and the real hub in this process, over real sockets.
// Each device is a Yjs document with the y-websocket link of the page.

const FILE_ID = "0123456789abcdef0123"
const ROOM = `ink-${FILE_ID}`

interface Running {
  hub: Hub
  server: http.Server
  port: number
}

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  while (cleanups.length > 0) await (cleanups.pop() as () => Promise<void>)()
})

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "x-pdf-sync-test-"))
  cleanups.push(() => rm(dir, { recursive: true, force: true }))
  return dir
}

async function startHub(dir: string, port = 0): Promise<Running> {
  const hub = await createHub({ dataDir: dir, allowOrigin: () => true, saveDelayMs: 20, unloadGraceMs: 50, log: () => undefined })
  const server = http.createServer((req, res) => {
    if (!hub.handleRequest(req, res)) {
      res.writeHead(404)
      res.end()
    }
  })
  hub.attach(server)
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve))
  return { hub, server, port: (server.address() as AddressInfo).port }
}

async function stopHub(running: Running): Promise<void> {
  await running.hub.close()
  running.server.closeAllConnections()
  await new Promise<void>((resolve) => running.server.close(() => resolve()))
}

function device(port: number, name: string, pages = 2): { ink: InkDoc; link: RoomLink; name: string } {
  const doc = new Y.Doc()
  const ink = new InkDoc(doc, pages)
  const link = new RoomLink(doc, ROOM, { serverUrl: `ws://127.0.0.1:${port}/sync`, WebSocketPolyfill: WebSocket as unknown as typeof globalThis.WebSocket })
  cleanups.push(async () => {
    await link.destroy(100)
    ink.destroy()
  })
  return { ink, link, name }
}

function draw(d: { ink: InkDoc; name: string }, page: number, y: number): string {
  const stroke = makeStroke({ tool: "pen", color: "#000000", width: 2, points: [10, y, 100, y], device: d.name, time: Date.now() })
  d.ink.endStep()
  d.ink.addStroke(pageKey(page), stroke)
  d.ink.endStep()
  return stroke.id
}

const ids = (ink: InkDoc, page: number): string[] =>
  ink
    .strokes(pageKey(page))
    .map((s) => s.id)
    .sort()

async function until(test: () => boolean, ms = 5000): Promise<void> {
  const end = Date.now() + ms
  while (!test()) {
    if (Date.now() > end) throw new Error("timed out")
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

describe("sync through the hub", () => {
  it("keeps the strokes of both devices when one draws offline", async () => {
    const running = await startHub(await tempDir())
    cleanups.push(() => stopHub(running))
    const a = device(running.port, "A")
    const b = device(running.port, "B")
    expect(await a.link.whenSynced(3000)).toBe(true)
    expect(await b.link.whenSynced(3000)).toBe(true)

    const first = draw(a, 1, 10)
    await until(() => ids(b.ink, 1).includes(first))

    // B goes offline. Both draw on the same page.
    b.link.provider.disconnect()
    const offline = [draw(b, 1, 20), draw(b, 1, 30)]
    const online = [draw(a, 1, 40), draw(a, 1, 50)]
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(ids(b.ink, 1)).not.toContain(online[0])

    b.link.provider.connect()
    const all = [first, ...offline, ...online].sort()
    await until(() => ids(a.ink, 1).join() === all.join() && ids(b.ink, 1).join() === all.join())
    expect(ids(a.ink, 1)).toEqual(all)
    expect(ids(b.ink, 1)).toEqual(all)
  })

  it("keeps a new stroke when the other device erases at the same time", async () => {
    const running = await startHub(await tempDir())
    cleanups.push(() => stopHub(running))
    const a = device(running.port, "A")
    const b = device(running.port, "B")
    await a.link.whenSynced(3000)
    await b.link.whenSynced(3000)
    const old = draw(a, 1, 10)
    await until(() => ids(b.ink, 1).includes(old))

    b.link.provider.disconnect()
    // A erases the old stroke. B draws a new stroke over it, offline.
    a.ink.eraseWhole(pageKey(1), { ax: 50, ay: 10, bx: 50, by: 10, radius: 4 })
    const fresh = draw(b, 1, 10)
    expect(ids(a.ink, 1)).toEqual([])
    b.link.provider.connect()
    await until(() => ids(a.ink, 1).join() === fresh && ids(b.ink, 1).join() === fresh)
    expect(ids(a.ink, 1)).toEqual([fresh])
    expect(ids(b.ink, 1)).toEqual([fresh])
  })

  it("keeps the rooms after a hub restart, and takes the offline strokes after it", async () => {
    const dir = await tempDir()
    let running = await startHub(dir)
    const port = running.port
    const a = device(port, "A")
    await a.link.whenSynced(3000)
    const before = draw(a, 2, 10)
    await new Promise((resolve) => setTimeout(resolve, 200))
    await stopHub(running)

    // A draws while the hub is down.
    const during = draw(a, 2, 20)
    running = await startHub(dir, port)
    cleanups.push(() => stopHub(running))
    a.link.reconnectNow()
    const b = device(port, "B")
    await until(() => ids(b.ink, 2).length === 2, 8000)
    expect(ids(b.ink, 2)).toEqual([before, during].sort())
  })

  it("never undoes a stroke of another device", async () => {
    const running = await startHub(await tempDir())
    cleanups.push(() => stopHub(running))
    const a = device(running.port, "A")
    const b = device(running.port, "B")
    await a.link.whenSynced(3000)
    await b.link.whenSynced(3000)
    const a1 = draw(a, 1, 10)
    const b1 = draw(b, 1, 20)
    const a2 = draw(a, 1, 30)
    await until(() => ids(a.ink, 1).length === 3 && ids(b.ink, 1).length === 3)

    // Undo on A removes only the last stroke of A.
    a.ink.undoManager.undo()
    await until(() => ids(b.ink, 1).length === 2)
    expect(ids(a.ink, 1)).toEqual([a1, b1].sort())
    expect(ids(b.ink, 1)).toEqual([a1, b1].sort())

    // Undo on B removes the stroke of B and never a stroke of A.
    b.ink.undoManager.undo()
    expect(b.ink.undoManager.canUndo()).toBe(false)
    b.ink.undoManager.undo()
    await until(() => ids(a.ink, 1).length === 1)
    expect(ids(a.ink, 1)).toEqual([a1])
    expect(ids(b.ink, 1)).toEqual([a1])
    expect(a2).not.toBe(a1)
  })

  it("merges the library changes of two devices that worked offline", async () => {
    const running = await startHub(await tempDir())
    cleanups.push(() => stopHub(running))
    const docA = new Y.Doc()
    const docB = new Y.Doc()
    const libA = new Library(docA)
    const libB = new Library(docB)
    const url = `ws://127.0.0.1:${running.port}/sync`
    const polyfill = WebSocket as unknown as typeof globalThis.WebSocket
    const linkA = new RoomLink(docA, "library", { serverUrl: url, WebSocketPolyfill: polyfill })
    const linkB = new RoomLink(docB, "library", { serverUrl: url, WebSocketPolyfill: polyfill })
    cleanups.push(async () => {
      await linkA.destroy(100)
      await linkB.destroy(100)
    })
    await linkA.whenSynced(3000)
    await linkB.whenSynced(3000)
    const shared = libA.addFile({ name: "Notes", sha256: "a".repeat(64), size: 1, pageCount: 1, groupId: null })
    await until(() => libB.file(shared) !== null)

    linkB.provider.disconnect()
    const groupA = libA.createGroup("Work", null)
    const groupB = libB.createGroup("Home", null)
    if (!groupA.ok || !groupB.ok) throw new Error("createGroup failed")
    libA.moveFile(shared, groupA.value)
    libB.renameFile(shared, "Notes 2026")
    const fromB = libB.addFile({ name: "Scan", sha256: "b".repeat(64), size: 1, pageCount: 1, groupId: groupB.value })
    linkB.provider.connect()

    await until(() => libA.allFiles().length === 2 && libB.file(shared)?.groupId === groupA.value && libA.file(shared)?.name === "Notes 2026")
    for (const lib of [libA, libB]) {
      expect(lib.file(shared)).toMatchObject({ name: "Notes 2026", groupId: groupA.value })
      expect(lib.file(fromB)).toMatchObject({ name: "Scan", groupId: groupB.value })
      expect(lib.tree().groups.map((g) => g.name)).toEqual(["Home", "Work"])
    }
  })
})
