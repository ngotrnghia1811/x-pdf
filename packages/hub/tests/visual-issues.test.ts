import { existsSync, readFileSync, readdirSync } from "node:fs"
import { mkdir, mkdtemp, rm } from "node:fs/promises"
import http from "node:http"
import type { AddressInfo } from "node:net"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { APP_ORIGIN, isAllowedPlainOrigin } from "../src/origin-policy"
import { ID_FORM, PICTURE_LIMIT, PICTURE_PREFIX, VisualIssueStore, reportOrder, type VisualIssue } from "../src/visual-issues"
import { handleVisualIssueRequest } from "../src/visual-issues-routes"
import { assertTempDataDir, realHubFolder } from "./temp-data-dir"

// The route test of the visual issue reports (Q-A 2:10.4 line 6).
// It writes only under X_PDF_DATA_DIR, which the guard checks.

describe("the temp folder guard", () => {
  const home = "/Users/someone"
  it("fails when the variable is missing or empty", () => {
    expect(() => assertTempDataDir({}, home)).toThrow(/not set/)
    expect(() => assertTempDataDir({ X_PDF_DATA_DIR: "" }, home)).toThrow(/not set/)
  })
  it("fails for the real hub folder and for a folder inside it", () => {
    const real = realHubFolder(home)
    expect(real).toBe("/Users/someone/Library/Application Support/x-pdf/hub")
    expect(() => assertTempDataDir({ X_PDF_DATA_DIR: real }, home)).toThrow(/real hub folder/)
    expect(() => assertTempDataDir({ X_PDF_DATA_DIR: `${real}/` }, home)).toThrow(/real hub folder/)
    expect(() => assertTempDataDir({ X_PDF_DATA_DIR: `${real}/visual-issues` }, home)).toThrow(/real hub folder/)
    expect(() => assertTempDataDir({ X_PDF_DATA_DIR: `${home}/Library/Application Support/x-pdf/../x-pdf/hub` }, home)).toThrow(/real hub folder/)
  })
  it("accepts a temp folder", () => {
    expect(assertTempDataDir({ X_PDF_DATA_DIR: "/tmp/x-pdf-test/hub" }, home)).toBe("/tmp/x-pdf-test/hub")
  })
})

const BASE_REPORT = {
  comment: "The tag row looks wrong.",
  screen: "List",
  device: "ipad-m1",
  window: { width: 1590, height: 1160 },
  theme: "Dark",
  zoom: null,
}

// A small PNG header: the hub reads only the signature and the IHDR chunk.
function pngBytes(width = 40, height = 30, total = 0): Buffer {
  const head = Buffer.alloc(33)
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(head, 0)
  head.writeUInt32BE(13, 8)
  head.write("IHDR", 12, "latin1")
  head.writeUInt32BE(width, 16)
  head.writeUInt32BE(height, 20)
  return total > head.length ? Buffer.concat([head, Buffer.alloc(total - head.length, 1)]) : head
}

const dataUrl = (bytes: Buffer): string => `${PICTURE_PREFIX}${bytes.toString("base64")}`

describe("the visual issue routes", () => {
  let root = ""
  let dataDir = ""
  let store: VisualIssueStore
  let server: http.Server
  let base = ""
  let clock = Date.parse("2026-11-23T10:00:00Z")

  beforeEach(async () => {
    // WHY mkdir: the wrapper names the folder but does not create it.
    const parent = assertTempDataDir()
    await mkdir(parent, { recursive: true })
    root = await mkdtemp(path.join(parent, "visual-issues-test-"))
    dataDir = path.join(root, "hub")
    await mkdir(dataDir, { recursive: true })
    store = new VisualIssueStore(dataDir)
    clock = Date.parse("2026-11-23T10:00:00Z")
    server = http.createServer((req, res) => {
      if (!handleVisualIssueRequest(req, res, store, isAllowedPlainOrigin, () => new Date(clock))) {
        res.writeHead(404)
        res.end()
      }
    })
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })

  afterEach(async () => {
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
    await rm(root, { recursive: true, force: true })
  })

  const send = (method: string, url: string, body?: unknown, origin: string | null = APP_ORIGIN): Promise<Response> =>
    fetch(`${base}${url}`, {
      method,
      headers: { ...(origin ? { origin } : {}), ...(body === undefined ? {} : { "content-type": "application/json" }) },
      ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
    })

  async function create(extra: Record<string, unknown> = {}, picture: Buffer = pngBytes()): Promise<VisualIssue> {
    const response = await send("POST", "/visual-issues", { ...BASE_REPORT, picture: dataUrl(picture), ...extra })
    expect(response.status).toBe(201)
    return (await response.json()) as VisualIssue
  }

  it("creates a report with 201 and writes both files", async () => {
    const report = await create({ id: "20261123T095900Z-a1b2c3", createdAt: "2026-11-23T09:59:00.000Z", zoom: 1.5 })
    expect(report).toMatchObject({
      version: 1,
      id: "20261123T095900Z-a1b2c3",
      status: "Open",
      comment: "The tag row looks wrong.",
      screen: "List",
      device: "ipad-m1",
      window: { width: 1590, height: 1160 },
      theme: "Dark",
      zoom: 1.5,
      createdAt: "2026-11-23T09:59:00.000Z",
      picture: { file: "picture.png", width: 40, height: 30, bytes: 33 },
      resolution: null,
    })
    const folder = path.join(dataDir, "visual-issues", report.id)
    expect(readdirSync(folder).sort()).toEqual(["picture.png", "report.json"])
    expect(JSON.parse(readFileSync(path.join(folder, "report.json"), "utf8"))).toEqual(report)
    expect(readFileSync(path.join(folder, "picture.png")).equals(pngBytes())).toBe(true)
  })

  it("makes an id when the report has none, and takes the time of the hub", async () => {
    const report = await create()
    expect(report.id).toMatch(ID_FORM)
    expect(report.id.startsWith("20261123T100000Z-")).toBe(true)
    expect(report.createdAt).toBe("2026-11-23T10:00:00.000Z")
  })

  it("leaves no hidden temp folder behind", async () => {
    await create()
    await create()
    const names = readdirSync(path.join(dataDir, "visual-issues"))
    expect(names).toHaveLength(2)
    expect(names.every((name) => !name.startsWith("."))).toBe(true)
  })

  it("gives the stored report for the same id and changes nothing", async () => {
    const first = await create({ id: "20261123T095900Z-a1b2c3" })
    const again = await send("POST", "/visual-issues", { ...BASE_REPORT, comment: "Another text.", id: first.id, picture: dataUrl(pngBytes(7, 7)) })
    expect(again.status).toBe(200)
    expect(await again.json()).toEqual(first)
    expect(readdirSync(path.join(dataDir, "visual-issues"))).toEqual([first.id])
  })

  it("keeps one report for two sends of the same id at the same time", async () => {
    const body = { ...BASE_REPORT, id: "20261123T095900Z-0000aa", picture: dataUrl(pngBytes()) }
    const answers = await Promise.all([send("POST", "/visual-issues", body), send("POST", "/visual-issues", body), send("POST", "/visual-issues", body)])
    expect(answers.map((a) => a.status).every((status) => status === 200 || status === 201)).toBe(true)
    expect(answers.filter((a) => a.status === 201).length).toBe(1)
    expect(readdirSync(path.join(dataDir, "visual-issues"))).toEqual(["20261123T095900Z-0000aa"])
  })

  it("lists open reports first, newest first, with the counts", async () => {
    const a = await create({ id: "20261123T090000Z-000001", createdAt: "2026-11-23T09:00:00Z" })
    const b = await create({ id: "20261123T091000Z-000002", createdAt: "2026-11-23T09:10:00Z" })
    const c = await create({ id: "20261123T092000Z-000003", createdAt: "2026-11-23T09:20:00Z" })
    await send("POST", `/visual-issues/${c.id}/resolve`, { note: "done" })
    const list = (await (await send("GET", "/visual-issues", undefined, null)).json()) as { open: number; resolved: number; reports: VisualIssue[] }
    expect(list.open).toBe(2)
    expect(list.resolved).toBe(1)
    expect(list.reports.map((r) => r.id)).toEqual([b.id, a.id, c.id])
  })

  it("filters by status and refuses a wrong filter", async () => {
    const a = await create()
    clock += 60_000
    const b = await create()
    await send("POST", `/visual-issues/${a.id}/resolve`, {})
    const open = (await (await send("GET", "/visual-issues?status=open", undefined, null)).json()) as { reports: VisualIssue[]; open: number; resolved: number }
    expect(open.reports.map((r) => r.id)).toEqual([b.id])
    expect(open.open).toBe(1)
    expect(open.resolved).toBe(1)
    const resolved = (await (await send("GET", "/visual-issues?status=resolved", undefined, null)).json()) as { reports: VisualIssue[] }
    expect(resolved.reports.map((r) => r.id)).toEqual([a.id])
    expect((await send("GET", "/visual-issues?status=other", undefined, null)).status).toBe(400)
  })

  it("lists an empty folder", async () => {
    const response = await send("GET", "/visual-issues", undefined, null)
    expect(await response.json()).toEqual({ open: 0, resolved: 0, reports: [] })
  })

  it("sorts like the list page", () => {
    const make = (id: string, status: "Open" | "Resolved", createdAt: string): VisualIssue => ({ ...(BASE_REPORT as unknown as VisualIssue), id, status, createdAt })
    const sorted = [make("b", "Resolved", "2026-01-03"), make("a", "Open", "2026-01-01"), make("c", "Open", "2026-01-02")].sort(reportOrder)
    expect(sorted.map((r) => r.id)).toEqual(["c", "a", "b"])
  })

  it("answers one report and 404 for an unknown or a bad id", async () => {
    const report = await create()
    const one = await send("GET", `/visual-issues/${report.id}`, undefined, null)
    expect(one.status).toBe(200)
    expect(await one.json()).toEqual(report)
    expect((await send("GET", "/visual-issues/20261123T000000Z-ffffff", undefined, null)).status).toBe(404)
    expect((await send("GET", "/visual-issues/..%2Fhub", undefined, null)).status).toBe(404)
    expect((await send("GET", "/visual-issues/not-an-id", undefined, null)).status).toBe(404)
  })

  it("answers the picture as a PNG, and 404 when there is none", async () => {
    const report = await create({}, pngBytes(10, 20, 500))
    const response = await send("GET", `/visual-issues/${report.id}/picture.png`, undefined, null)
    expect(response.status).toBe(200)
    expect(response.headers.get("content-type")).toBe("image/png")
    expect(Buffer.from(await response.arrayBuffer()).equals(pngBytes(10, 20, 500))).toBe(true)
    expect((await send("GET", "/visual-issues/20261123T000000Z-ffffff/picture.png", undefined, null)).status).toBe(404)
  })

  it("resolves with a note and a time, then gives 409", async () => {
    const report = await create()
    clock += 90_000
    const response = await send("POST", `/visual-issues/${report.id}/resolve`, { note: "  Fixed in commit abc1234.  " })
    expect(response.status).toBe(200)
    const resolved = (await response.json()) as VisualIssue
    expect(resolved.status).toBe("Resolved")
    expect(resolved.resolution).toEqual({ note: "Fixed in commit abc1234.", time: "2026-11-23T10:01:30.000Z" })
    expect(resolved.comment).toBe(report.comment)
    expect(JSON.parse(readFileSync(path.join(dataDir, "visual-issues", report.id, "report.json"), "utf8"))).toEqual(resolved)
    const second = await send("POST", `/visual-issues/${report.id}/resolve`, { note: "again" })
    expect(second.status).toBe(409)
    const kept = (await (await send("GET", `/visual-issues/${report.id}`, undefined, null)).json()) as VisualIssue
    expect(kept.resolution?.note).toBe("Fixed in commit abc1234.")
  })

  it("resolves with no body and refuses a long note", async () => {
    const a = await create()
    expect((await send("POST", `/visual-issues/${a.id}/resolve`)).status).toBe(200)
    clock += 60_000
    const b = await create()
    expect((await send("POST", `/visual-issues/${b.id}/resolve`, { note: "x".repeat(2001) })).status).toBe(400)
    expect((await send("POST", `/visual-issues/${b.id}/resolve`, { note: "x".repeat(2000) })).status).toBe(200)
    expect((await send("POST", "/visual-issues/20261123T000000Z-ffffff/resolve", {})).status).toBe(404)
  })

  it("gives one 200 and one 409 for two resolves at the same time", async () => {
    const report = await create()
    const answers = await Promise.all([send("POST", `/visual-issues/${report.id}/resolve`, { note: "a" }), send("POST", `/visual-issues/${report.id}/resolve`, { note: "b" })])
    expect(answers.map((a) => a.status).sort()).toEqual([200, 409])
  })

  it("gives 403 for a write with no Origin or a wrong Origin", async () => {
    const report = await create()
    const body = { ...BASE_REPORT, picture: dataUrl(pngBytes()) }
    expect((await send("POST", "/visual-issues", body, null)).status).toBe(403)
    expect((await send("POST", "/visual-issues", body, "https://evil.example")).status).toBe(403)
    expect((await send("POST", "/visual-issues", body, "https://localhost:17028")).status).toBe(403)
    expect((await send("POST", `/visual-issues/${report.id}/resolve`, {}, null)).status).toBe(403)
    expect((await send("POST", `/visual-issues/${report.id}/resolve`, {}, "https://evil.example")).status).toBe(403)
    const list = (await (await send("GET", "/visual-issues", undefined, null)).json()) as { open: number }
    expect(list.open).toBe(1)
  })

  it("gives 403 for a read with a wrong Origin, and allows a read with none", async () => {
    const report = await create()
    expect((await send("GET", "/visual-issues", undefined, "https://evil.example")).status).toBe(403)
    expect((await send("GET", `/visual-issues/${report.id}/picture.png`, undefined, "https://evil.example")).status).toBe(403)
    expect((await send("GET", "/visual-issues", undefined, null)).status).toBe(200)
    expect((await send("GET", "/visual-issues", undefined, APP_ORIGIN)).status).toBe(200)
  })

  it("gives 413 for a picture over 4 MB, and takes one of exactly 4 MB", async () => {
    const over = await send("POST", "/visual-issues", { ...BASE_REPORT, picture: dataUrl(pngBytes(100, 100, PICTURE_LIMIT + 1)) })
    expect(over.status).toBe(413)
    expect(existsSync(path.join(dataDir, "visual-issues"))).toBe(false)
    const exact = await send("POST", "/visual-issues", { ...BASE_REPORT, picture: dataUrl(pngBytes(100, 100, PICTURE_LIMIT)) })
    expect(exact.status).toBe(201)
  })

  it("gives 413 for a body over 6 MB", async () => {
    const response = await send("POST", "/visual-issues", JSON.stringify({ ...BASE_REPORT, picture: "x".repeat(7 * 1024 * 1024) }))
    expect(response.status).toBe(413)
  })

  it("gives 400 for a bad comment", async () => {
    const picture = dataUrl(pngBytes())
    for (const comment of ["", "   ", "x".repeat(5001), 5, null, undefined]) {
      const response = await send("POST", "/visual-issues", { ...BASE_REPORT, comment, picture })
      expect(response.status, String(comment).slice(0, 10)).toBe(400)
    }
    expect((await send("POST", "/visual-issues", { ...BASE_REPORT, comment: "x".repeat(5000), picture })).status).toBe(201)
  })

  it("gives 400 for a bad picture, a bad field or a body that is not JSON", async () => {
    const picture = dataUrl(pngBytes())
    const cases: Record<string, unknown>[] = [
      { picture: "data:image/jpeg;base64,AAAA" },
      { picture: dataUrl(Buffer.from("not a png at all, just text bytes")) },
      { picture: undefined },
      { picture, window: { width: 0, height: 10 } },
      { picture, window: null },
      { picture, screen: "" },
      { picture, theme: 5 },
      { picture, zoom: "big" },
      { picture, id: "../evil" },
      { picture, createdAt: "yesterday" },
    ]
    for (const extra of cases) {
      const response = await send("POST", "/visual-issues", { ...BASE_REPORT, ...extra })
      expect(response.status, JSON.stringify(Object.keys(extra))).toBe(400)
    }
    expect((await send("POST", "/visual-issues", "{not json")).status).toBe(400)
    expect((await send("POST", "/visual-issues", "[1]")).status).toBe(400)
  })

  it("has no route that deletes or reopens a report", async () => {
    const report = await create()
    expect((await send("DELETE", `/visual-issues/${report.id}`)).status).toBe(405)
    expect((await send("PUT", `/visual-issues/${report.id}`, {})).status).toBe(405)
    expect((await send("POST", `/visual-issues/${report.id}`, {})).status).toBe(405)
    expect((await send("GET", `/visual-issues/${report.id}/resolve`, undefined, null)).status).toBe(405)
    expect((await send("DELETE", "/visual-issues")).status).toBe(405)
    expect((await send("POST", `/visual-issues/${report.id}/reopen`, {})).status).toBe(404)
    expect(existsSync(path.join(dataDir, "visual-issues", report.id, "report.json"))).toBe(true)
  })

  it("skips a folder with a broken report.json in the list", async () => {
    await create()
    await mkdir(path.join(dataDir, "visual-issues", "20261123T000000Z-bad000"), { recursive: true })
    const list = (await (await send("GET", "/visual-issues", undefined, null)).json()) as { reports: VisualIssue[] }
    expect(list.reports).toHaveLength(1)
  })
})
