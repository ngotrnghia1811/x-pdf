import { mkdtemp, readFile, rm } from "node:fs/promises"
import http from "node:http"
import type { AddressInfo } from "node:net"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { ClientLogFile, MAX_LOG_BODY, formatLogLines, handleLogRequest } from "../src/client-log"

let dir = ""
let server: http.Server | null = null

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "x-pdf-client-log-"))
})

afterEach(async () => {
  server?.closeAllConnections()
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()))
  server = null
  await rm(dir, { recursive: true, force: true })
})

async function start(log: ClientLogFile): Promise<number> {
  server = http.createServer((req, res) => void handleLogRequest(req, res, log))
  await new Promise<void>((resolve) => server?.listen(0, "127.0.0.1", resolve))
  return (server.address() as AddressInfo).port
}

describe("format of the client log lines", () => {
  const at = new Date("2026-11-07T10:00:00.000Z")

  it("writes the time, the device, the kind and the text", () => {
    const lines = formatLogLines({ device: "ipad-1", lines: [{ t: Date.parse("2026-11-07T09:59:00Z"), kind: "render-timeout", text: "page 3" }] }, at)
    expect(lines).toEqual(["2026-11-07T09:59:00.000Z [ipad-1] render-timeout page 3"])
  })

  it("keeps one file line for each log line", () => {
    const lines = formatLogLines({ device: "a\nb", lines: [{ kind: "x\ny", text: "one\ntwo\r\nthree" }] }, at)
    expect(lines).toHaveLength(1)
    expect(lines?.[0]).toBe("2026-11-07T10:00:00.000Z [a b] x y one two three")
  })

  it("cuts a long text and refuses a wrong shape", () => {
    const long = formatLogLines({ device: "d", lines: [{ kind: "k", text: "x".repeat(5000) }] }, at)
    expect(long?.[0]?.length).toBeLessThan(700)
    expect(formatLogLines(null, at)).toBeNull()
    expect(formatLogLines({ device: 1, lines: [] }, at)).toBeNull()
    expect(formatLogLines({ device: "d", lines: "no" }, at)).toBeNull()
  })

  it("takes at most 200 lines from one request", () => {
    const lines = Array.from({ length: 500 }, () => ({ kind: "k", text: "t" }))
    expect(formatLogLines({ device: "d", lines }, at)).toHaveLength(200)
  })
})

describe("the client log file", () => {
  it("appends lines under logs/client.log", async () => {
    const log = new ClientLogFile(dir)
    await log.append(["one"])
    await log.append(["two", "three"])
    expect(await readFile(log.file, "utf8")).toBe("one\ntwo\nthree\n")
  })

  it("rotates at the size limit and keeps one old file", async () => {
    const log = new ClientLogFile(dir, 20)
    await log.append(["a".repeat(30)])
    await log.append(["second"])
    expect(await readFile(`${log.file}.1`, "utf8")).toBe(`${"a".repeat(30)}\n`)
    expect(await readFile(log.file, "utf8")).toBe("second\n")
    await log.append(["b".repeat(30)])
    await log.append(["third"])
    expect(await readFile(`${log.file}.1`, "utf8")).toBe(`second\n${"b".repeat(30)}\n`)
    expect(await readFile(log.file, "utf8")).toBe("third\n")
  })

  it("does not break when two requests write at the same time", async () => {
    const log = new ClientLogFile(dir)
    await Promise.all(Array.from({ length: 20 }, (_, i) => log.append([`line ${i}`])))
    const text = await readFile(log.file, "utf8")
    expect(text.trim().split("\n")).toHaveLength(20)
  })
})

describe("POST /log", () => {
  it("stores the lines and answers 204", async () => {
    const log = new ClientLogFile(dir)
    const port = await start(log)
    const body = JSON.stringify({ device: "mini", lines: [{ t: 1_700_000_000_000, kind: "render-error", text: "page 2 failed" }] })
    const res = await fetch(`http://127.0.0.1:${port}/log`, { method: "POST", headers: { "content-type": "text/plain" }, body })
    expect(res.status).toBe(204)
    expect(await readFile(log.file, "utf8")).toContain("[mini] render-error page 2 failed")
  })

  it("refuses a body over 64 KB, a bad body and another method", async () => {
    const log = new ClientLogFile(dir)
    const port = await start(log)
    const url = `http://127.0.0.1:${port}/log`
    const big = await fetch(url, { method: "POST", body: "x".repeat(MAX_LOG_BODY + 10) })
    expect(big.status).toBe(413)
    expect((await fetch(url, { method: "POST", body: "not json" })).status).toBe(400)
    expect((await fetch(url, { method: "POST", body: JSON.stringify({ device: 1 }) })).status).toBe(400)
    expect((await fetch(url)).status).toBe(405)
    await expect(readFile(log.file, "utf8")).rejects.toThrow()
  })
})
