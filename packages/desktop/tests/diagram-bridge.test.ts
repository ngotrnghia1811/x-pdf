import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { sceneText, sha256Of, textBytes, type DiagramEntry, type SaveRequest } from "../../editor/src/diagrams/diagram-model"
import { DiagramSource, listFromFiles, sceneFromFile } from "../src/main/diagrams/diagram-source"
import { listItems } from "../src/main/diagrams/openchamber"
import { parsePortsEnv, scanProjects, scanRoots, scanWorkspaces, type Project, type Workspace } from "../src/main/diagrams/scan"
import { processRequest, reasonOf } from "../src/main/diagrams/save-request"
import { chooseServer } from "../src/main/diagrams/server-choice"

let root = ""

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "x-pdf-bridge-"))
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

async function makeProject(name: string, workspaces: Record<string, string> = {}): Promise<Project> {
  const dir = path.join(root, name)
  await mkdir(path.join(dir, ".opencode-v2", "diagrams"), { recursive: true })
  for (const [workspace, ports] of Object.entries(workspaces)) {
    await mkdir(path.join(dir, ".opencode-v2", "local", workspace), { recursive: true })
    await writeFile(path.join(dir, ".opencode-v2", "local", workspace, "ports.env"), ports)
  }
  return { path: dir, name }
}

describe("scan of projects and workspaces", () => {
  it("reads OC2_UI_PORT from a ports.env", () => {
    expect(parsePortsEnv("OC2_ROOT=/x\nOC2_UI_PORT=4722\nOC2_X=1\n")).toBe(4722)
    expect(parsePortsEnv('export OC2_UI_PORT="4810"')).toBe(4810)
    expect(parsePortsEnv("OC2_UI_PORT=abc")).toBeNull()
    expect(parsePortsEnv("OC2_UI_PORT=99999")).toBeNull()
    expect(parsePortsEnv("")).toBeNull()
  })

  it("uses the two default roots, the variable, and no root in a test run", () => {
    expect(scanRoots({}, "/home/a", false)).toEqual(["/home/a/git_repo", "/home/a/projects"])
    expect(scanRoots({ X_PDF_DIAGRAM_ROOTS: "/one:/two:" }, "/home/a", false)).toEqual(["/one", "/two"])
    expect(scanRoots({}, "/home/a", true)).toEqual([])
    expect(scanRoots({ X_PDF_DIAGRAM_ROOTS: "/one" }, "/home/a", true)).toEqual(["/one"])
  })

  it("finds the projects with a diagrams folder and the workspaces with a port", async () => {
    await makeProject("alpha", { main: "OC2_UI_PORT=4701\n", broken: "nothing\n" })
    await makeProject("beta")
    await mkdir(path.join(root, "plain"), { recursive: true })
    await mkdir(path.join(root, ".hidden", ".opencode-v2", "diagrams"), { recursive: true })
    const projects = await scanProjects([root, path.join(root, "missing")])
    expect(projects.map((project) => project.name).sort()).toEqual(["alpha", "beta"])
    const workspaces = await scanWorkspaces([root])
    expect(workspaces).toEqual([{ name: "main", dir: path.join(root, "alpha"), port: 4701 }])
  })
})

describe("server choice", () => {
  const ws = (name: string, dir: string, port: number): Workspace => ({ name, dir, port })

  it("prefers the longest history, then a workspace in the project, then the lowest port", () => {
    const project = "/p/proj"
    const other = ws("a", "/p/other", 4700)
    const own = ws("b", "/p/proj", 4710)
    const low = ws("c", "/p/third", 4690)
    expect(chooseServer(project, [{ workspace: other, versionCount: 5 }, { workspace: own, versionCount: 2 }])?.workspace).toBe(other)
    expect(chooseServer(project, [{ workspace: other, versionCount: 2 }, { workspace: own, versionCount: 2 }])?.workspace).toBe(own)
    expect(chooseServer(project, [{ workspace: other, versionCount: 0 }, { workspace: low, versionCount: 0 }])?.workspace).toBe(low)
    expect(chooseServer(project, [])).toBeNull()
  })
})

// A fake OpenChamber with the route rules of diagrams.js: list, read, PUT with
// expected and 409, picture PUT.
function fakeFetch(options: { version?: number; down?: boolean; status?: number; versionCount?: number } = {}): { fetch: typeof fetch; calls: { method: string; url: string; body: unknown }[] } {
  const calls: { method: string; url: string; body: unknown }[] = []
  let version = options.version ?? 3
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = String(input)
    const method = init?.method ?? "GET"
    let body: unknown = init?.body ?? null
    if (typeof body === "string") body = JSON.parse(body)
    calls.push({ method, url, body })
    if (options.down) throw new TypeError("fetch failed")
    const json = (status: number, value: unknown): Response => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } })
    if (options.status && method === "PUT" && !url.includes("/picture")) return json(options.status, { error: "Refused." })
    if (method === "GET" && url.includes("/api/oc2/diagrams?")) return json(200, { diagrams: [{ slug: "one", title: "One", line: "", version, author: "you", time: 100, drawn: true }] })
    if (method === "GET") return json(200, { slug: "one", title: "One", version, versionCount: options.versionCount ?? 4, drawn: true, scene: { type: "excalidraw", elements: [{ id: "a", type: "rectangle" }] } })
    if (url.includes("/picture")) return json(200, { ok: true, version })
    const expected = (body as { expected?: number }).expected
    if (expected !== version) return json(409, { error: "changed", conflict: version })
    version += 1
    return json(200, { ok: true, version, unchanged: false, diagram: { title: "One", time: 200, version } })
  }) as typeof fetch
  return { fetch: fetchImpl, calls }
}

const SCENE = sceneText({ type: "excalidraw", version: 2, source: "oc2", elements: [{ id: "a", type: "rectangle" }], appState: {}, files: {} })

async function request(over: Partial<SaveRequest> = {}): Promise<{ request: SaveRequest; bytes: Map<string, Uint8Array> }> {
  const bytes = textBytes(SCENE)
  const sha = await sha256Of(bytes)
  const picture = textBytes("png")
  const pic = await sha256Of(picture)
  return {
    request: { id: "r1", key: "k", mac: "Mac", base: 3, sha, pic, device: "iPad 3fa9", time: 1, keep: false, ...over },
    bytes: new Map([[sha, bytes], [pic, picture]]),
  }
}

const entry: DiagramEntry = { key: "Mac|/p/proj|one", mac: "Mac", project: "proj", path: "/p/proj", slug: "one", title: "One", version: 3, time: 100, drawn: true, sha: "a".repeat(64), pic: "" }
const project: Project = { path: "/p/proj", name: "proj" }
const workspace: Workspace = { name: "main", dir: "/p/proj", port: 4701 }

describe("answer to a save request", () => {
  it("saves with author you, the expected version and the reason, then sends the picture", async () => {
    const fake = fakeFetch()
    const { request: req, bytes } = await request()
    const done = await processRequest(req, { source: new DiagramSource([workspace], fake.fetch), project, entry, hubBytes: async (sha) => bytes.get(sha) ?? null, now: () => 500 })
    expect(done.outcome).toEqual({ state: "saved", version: 4, time: 500 })
    expect(done.entry).toMatchObject({ version: 4, sha: req.sha, pic: req.pic, time: 200 })
    const put = fake.calls.find((call) => call.method === "PUT" && !call.url.includes("/picture"))
    expect(put?.body).toMatchObject({ author: "you", expected: 3, reason: "Saved in x-pdf on iPad 3fa9" })
    expect(put?.body).not.toHaveProperty("sessionId")
    expect(fake.calls.filter((call) => call.url.includes("/picture")).map((call) => call.url)).toEqual([expect.stringContaining("/picture?version=4&directory=")])
  })

  it("answers a conflict with the current version and writes nothing", async () => {
    const fake = fakeFetch({ version: 5 })
    const { request: req, bytes } = await request({ base: 3 })
    const done = await processRequest(req, { source: new DiagramSource([workspace], fake.fetch), project, entry, hubBytes: async (sha) => bytes.get(sha) ?? null, now: () => 1 })
    expect(done.outcome).toEqual({ state: "conflict", current: 5, time: 1 })
    expect(done.entry).toBeNull()
    expect(fake.calls.some((call) => call.url.includes("/picture"))).toBe(false)
  })

  it("keep mine sends the current version as expected and says so in the reason", async () => {
    const fake = fakeFetch({ version: 5 })
    const { request: req, bytes } = await request({ base: 5, keep: true })
    const done = await processRequest(req, { source: new DiagramSource([workspace], fake.fetch), project, entry, hubBytes: async (sha) => bytes.get(sha) ?? null, now: () => 1 })
    expect(done.outcome).toMatchObject({ state: "saved", version: 6 })
    expect(reasonOf(req)).toContain("Kept mine")
  })

  it("waits while no server runs, and never reads the scene then", async () => {
    const fake = fakeFetch({ down: true })
    const { request: req } = await request()
    let asked = false
    const done = await processRequest(req, { source: new DiagramSource([workspace], fake.fetch), project, entry, hubBytes: async () => ((asked = true), null), now: () => 1 })
    expect(done.outcome).toMatchObject({ state: "waiting" })
    expect(asked).toBe(false)
    const none = await processRequest(req, { source: new DiagramSource([], fake.fetch), project, entry, hubBytes: async () => null, now: () => 1 })
    expect(none.outcome).toMatchObject({ state: "waiting", reason: expect.stringContaining("No OpenChamber workspace") })
  })

  it("fails with a plain reason for a refused save, a missing scene and a bad scene", async () => {
    const { request: req, bytes } = await request()
    const refused = await processRequest(req, { source: new DiagramSource([workspace], fakeFetch({ status: 400 }).fetch), project, entry, hubBytes: async (sha) => bytes.get(sha) ?? null, now: () => 1 })
    expect(refused.outcome).toEqual({ state: "failed", reason: "Refused.", time: 1 })
    const login = await processRequest(req, { source: new DiagramSource([workspace], fakeFetch({ status: 401 }).fetch), project, entry, hubBytes: async (sha) => bytes.get(sha) ?? null, now: () => 1 })
    expect(login.outcome).toMatchObject({ state: "failed", reason: expect.stringContaining("login") })
    const missing = await processRequest(req, { source: new DiagramSource([workspace], fakeFetch().fetch), project, entry, hubBytes: async () => null, now: () => 1 })
    expect(missing.outcome).toMatchObject({ state: "failed" })
    const bad = await processRequest(req, { source: new DiagramSource([workspace], fakeFetch().fetch), project, entry, hubBytes: async () => textBytes("not json"), now: () => 1 })
    expect(bad.outcome).toMatchObject({ state: "failed", reason: "The scene is not valid JSON." })
  })

  it("refuses a scene over 8 MB", async () => {
    const { request: req } = await request()
    const done = await processRequest(req, { source: new DiagramSource([workspace], fakeFetch().fetch), project, entry, hubBytes: async () => new Uint8Array(9 * 1024 * 1024), now: () => 1 })
    expect(done.outcome).toMatchObject({ state: "failed", reason: expect.stringContaining("8 MB") })
  })
})

describe("reading a project", () => {
  it("reads the list and the scene from the files when no server runs", async () => {
    const project = await makeProject("files")
    const folder = path.join(project.path, ".opencode-v2", "diagrams")
    await writeFile(path.join(folder, "one.json"), JSON.stringify({ title: "One", version: 2, time: 50, drawn: true }))
    await writeFile(path.join(folder, "one.excalidraw"), JSON.stringify({ type: "excalidraw", elements: [{ id: "a", type: "rectangle" }] }, null, 2))
    await writeFile(path.join(folder, "two.json"), JSON.stringify({ title: "Draft", version: 1, time: 10, drawn: false }))
    await writeFile(path.join(folder, "Bad Name.json"), "{}")
    await writeFile(path.join(folder, "broken.json"), "{ not json")
    expect((await listFromFiles(project)).map((item) => item.slug).sort()).toEqual(["one", "two"])
    expect(await sceneFromFile(project, "one")).toBe(sceneText({ type: "excalidraw", elements: [{ id: "a", type: "rectangle" }] }))
    expect(await sceneFromFile(project, "nope")).toBeNull()
    const source = new DiagramSource([], fakeFetch({ down: true }).fetch)
    expect((await source.list(project)).via).toBe("files")
    expect(await source.scene(project, "two", false)).toBe("")
  })

  it("reads from a server that answers 200 and falls back when it does not", async () => {
    const project = await makeProject("served")
    const fake = fakeFetch()
    const source = new DiagramSource([{ name: "main", dir: project.path, port: 4701 }], fake.fetch)
    const answer = await source.list(project)
    expect(answer.via).toBe("server")
    expect(answer.items).toEqual([{ slug: "one", title: "One", version: 3, time: 100, drawn: true }])
    expect(await source.scene(project, "one", true)).toContain('"rectangle"')
    expect(listItems({ status: 200, body: { diagrams: [{ slug: 1 }] }, error: "" })).toEqual([])
  })
})
