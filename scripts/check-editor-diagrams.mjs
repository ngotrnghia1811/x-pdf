// The browser steps for the diagrams of unit 4.8: view and edit the oc2 project
// diagrams in x-pdf, on two devices, through the hub and a bridge for each Mac.
// `X_PDF_CHECK_ONLY=diagrams pnpm check:editor` runs these steps alone.
//
// What runs here, all on this machine and all on throwaway folders:
// - the real hub (started by check-editor.mjs),
// - one FAKE OpenChamber server for each fake Mac, with the route rules of
//   diagrams.js of the oc2 repo (list, read, PUT with expected and 409,
//   picture PUT, 403 for a folder that is not a project, 8 MB and 4 MB limits),
// - one real bridge (bridge-cli.ts) for each fake Mac, in a child process,
// - two browser contexts: the iPad size (touch) and the Mac size.
// A real OpenChamber server (ports 4700 to 4799) and a real .opencode-v2
// folder are never touched. The roots of the bridges are throwaway folders.
//
// All pen and finger input is synthetic Pointer Events, like the other checks.

import { spawn } from "node:child_process"
import http from "node:http"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const REAL_SCENE = "/Users/you/git_repo/x-pdf/.opencode-v2/diagrams/x-pdf-architecture-version-1-design.excalidraw"
const NOT_DRAWN = "Not drawn yet. Open it once in the Diagrams tab."

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function until(work, what, timeout = 20_000, step = 150) {
  const end = Date.now() + timeout
  let last = null
  while (Date.now() < end) {
    last = await work()
    if (last) return last
    await sleep(step)
  }
  throw new Error(`Waited ${timeout} ms for: ${what}`)
}

// ---- The fake OpenChamber ------------------------------------------------------

function readBody(req, limit) {
  return new Promise((resolve) => {
    const chunks = []
    let size = 0
    req.on("data", (chunk) => {
      size += chunk.length
      if (size <= limit) chunks.push(chunk)
    })
    req.on("end", () => resolve(size > limit ? null : Buffer.concat(chunks)))
  })
}

// One fake server with the diagrams of some projects. `folders` are project folders.
export function fakeOpenChamber(label, folders) {
  const projects = new Map()
  for (const folder of folders) {
    const dir = path.join(folder, ".opencode-v2", "diagrams")
    const diagrams = new Map()
    for (const name of readdirSync(dir)) {
      if (!name.endsWith(".json")) continue
      const slug = name.slice(0, -5)
      const meta = JSON.parse(readFileSync(path.join(dir, name), "utf8"))
      const file = path.join(dir, `${slug}.excalidraw`)
      diagrams.set(slug, { slug, title: meta.title, line: meta.line ?? "", version: meta.version, author: meta.author ?? "you", time: meta.time, drawn: meta.drawn, scene: meta.drawn ? JSON.parse(readFileSync(file, "utf8")) : null, versionCount: meta.version })
    }
    projects.set(realpathSync(folder), { folder, diagrams })
  }
  const log = { puts: [], pictures: [], requests: 0 }
  let server = null
  let port = 0

  const json = (res, status, value) => {
    res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" })
    res.end(JSON.stringify(value))
  }
  const summary = (d) => ({ slug: d.slug, title: d.title, line: d.line, version: d.version, author: d.author, time: d.time, drawn: d.drawn, outOfDate: false, reasons: [], sources: 0 })

  // The two files that OpenChamber writes on a save. The bridge reads them when no server runs.
  const writeFiles = (project, d) => {
    const dir = path.join(project.folder, ".opencode-v2", "diagrams")
    writeFileSync(path.join(dir, `${d.slug}.json`), JSON.stringify({ title: d.title, line: d.line, drawn: d.drawn, version: d.version, author: d.author, time: d.time, sources: [] }, null, 2))
    if (d.scene) writeFileSync(path.join(dir, `${d.slug}.excalidraw`), JSON.stringify(d.scene, null, 2))
  }

  const save = (project, d, scene, author, expected, sessionId) => {
    if (expected !== undefined && expected !== d.version) return { status: 409, body: { error: "The diagram changed while you edited it.", conflict: d.version } }
    const next = { ...scene, type: "excalidraw" }
    if (d.scene && JSON.stringify(d.scene) === JSON.stringify(next)) return { status: 200, body: { ok: true, version: d.version, unchanged: true, notice: { status: "none" }, diagram: summary(d) } }
    d.scene = next
    d.drawn = true
    d.version += 1
    d.versionCount += 1
    d.author = author
    d.time = Date.now()
    writeFiles(project, d)
    return { status: 200, body: { ok: true, version: d.version, unchanged: false, notice: { status: sessionId ? "sent" : "none" }, diagram: summary(d) } }
  }

  const handler = async (req, res) => {
    log.requests += 1
    const url = new URL(req.url, "http://x")
    const match = /^\/api\/oc2\/diagrams(?:\/([^/]+))?(\/picture)?$/.exec(url.pathname)
    if (!match) return json(res, 404, { error: "Not found" })
    const directory = url.searchParams.get("directory")
    if (!directory) return json(res, 400, { error: "A project folder is required." })
    let real = null
    try {
      real = realpathSync(directory)
    } catch {
      real = null
    }
    const project = real ? projects.get(real) : undefined
    if (!project) return json(res, 403, { error: "This folder is not the project of this workspace or a project of the list." })
    const slug = match[1]
    if (!slug) {
      if (req.method !== "GET") return json(res, 405, { error: "Method not allowed" })
      return json(res, 200, { diagrams: [...project.diagrams.values()].sort((a, b) => b.time - a.time).map((d) => ({ ...summary(d), file: path.join(project.folder, ".opencode-v2", "diagrams", `${d.slug}.json`) })) })
    }
    const d = project.diagrams.get(slug)
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) return json(res, 400, { error: "The request is not valid." })
    if (!match[2] && req.method === "GET") {
      if (!d) return json(res, 404, { error: "No such diagram." })
      return json(res, 200, { ...summary(d), mermaid: "", structure: null, mermaidKind: null, editable: false, scene: d.drawn ? d.scene : null, sourceList: [], versionCount: d.versionCount, file: "" })
    }
    if (!match[2] && req.method === "PUT") {
      const raw = await readBody(req, 8 * 1024 * 1024)
      if (raw === null) return json(res, 413, { error: "The body is larger than 8 MB." })
      let body
      try {
        body = JSON.parse(raw.toString("utf8"))
      } catch {
        return json(res, 400, { error: "The request is not valid." })
      }
      const goodScene = body && typeof body.scene === "object" && body.scene !== null && Array.isArray(body.scene.elements) && body.scene.elements.every((e) => typeof e?.id === "string" && typeof e?.type === "string")
      const goodAuthor = body.author === undefined || body.author === "you" || body.author === "OpenChamber"
      const goodReason = body.reason === undefined || (typeof body.reason === "string" && body.reason.trim().length <= 300)
      const goodExpected = body.expected === undefined || (Number.isInteger(body.expected) && body.expected >= 0)
      if (!goodScene || !goodAuthor || !goodReason || !goodExpected) return json(res, 400, { error: "The request is not valid." })
      log.puts.push({ slug, author: body.author ?? "you", reason: body.reason ?? "", expected: body.expected, sessionId: body.sessionId, elements: body.scene.elements, scene: body.scene, at: Date.now() })
      if (!d) return json(res, 404, { error: "No such diagram." })
      const answer = save(project, d, body.scene, body.author ?? "you", body.expected, body.sessionId)
      return json(res, answer.status, answer.body)
    }
    if (match[2] && req.method === "PUT") {
      const raw = await readBody(req, 4 * 1024 * 1024)
      if (raw === null) return json(res, 413, { error: "The body is larger than 4 MB." })
      const version = Number(url.searchParams.get("version"))
      if (!Number.isInteger(version) || version < 1 || raw.length === 0) return json(res, 400, { error: "The request is not valid." })
      if (!d) return json(res, 404, { error: "No such diagram." })
      if (d.version !== version) return json(res, 409, { error: "The diagram changed after the picture was made.", conflict: d.version })
      log.pictures.push({ slug, version, bytes: raw.length, png: raw.subarray(0, 8).toString("hex") === "89504e470d0a1a0a" })
      return json(res, 200, { ok: true, version, width: 0, height: 0, bytes: raw.length })
    }
    return json(res, 405, { error: "Method not allowed" })
  }

  const listen = () =>
    new Promise((resolve, reject) => {
      server = http.createServer((req, res) => void handler(req, res).catch((error) => json(res, 500, { error: String(error) })))
      server.once("error", reject)
      server.listen(port, "127.0.0.1", () => {
        port = server.address().port
        resolve()
      })
    })

  return {
    label,
    log,
    get port() {
      return port
    },
    start: listen,
    stop: () =>
      new Promise((resolve) => {
        if (!server) return resolve()
        const closing = server
        server = null
        closing.closeAllConnections?.()
        closing.close(() => resolve())
      }),
    version: (folder, slug) => projects.get(realpathSync(folder)).diagrams.get(slug).version,
    scene: (folder, slug) => projects.get(realpathSync(folder)).diagrams.get(slug).scene,
    // A change that does not come from x-pdf: a Save in the Diagrams tab or a write of the agent.
    external: (folder, slug, scene, author = "OpenChamber") => {
      const project = projects.get(realpathSync(folder))
      return save(project, project.diagrams.get(slug), scene, author, undefined, undefined).body.version
    },
  }
}

// ---- Throwaway projects --------------------------------------------------------

export function rect(id, x, y, text) {
  return { id, type: "rectangle", x, y, width: 160, height: 70, angle: 0, strokeColor: "#1e1e1e", backgroundColor: "#a5d8ff", fillStyle: "solid", strokeWidth: 2, strokeStyle: "solid", roughness: 1, opacity: 100, groupIds: [], frameId: null, roundness: { type: 3 }, seed: x + y, version: 1, versionNonce: x * 7 + y, isDeleted: false, boundElements: null, updated: 1, link: null, locked: false, index: `a${id.length}${String.fromCharCode(97 + (x % 20))}`, customData: { text } }
}

export function sceneOf(elements) {
  return { type: "excalidraw", version: 2, source: "oc2", elements, appState: { viewBackgroundColor: "#ffffff" }, files: {} }
}

function writeDiagram(folder, slug, { title, version, drawn = true, scene = null, ageMs = 3_600_000 }) {
  const dir = path.join(folder, ".opencode-v2", "diagrams")
  mkdirSync(dir, { recursive: true })
  writeFileSync(path.join(dir, `${slug}.json`), JSON.stringify({ title, line: "", drawn, version, author: "OpenChamber", time: Date.now() - ageMs, sources: [] }, null, 2))
  if (drawn) writeFileSync(path.join(dir, `${slug}.excalidraw`), JSON.stringify(scene, null, 2))
}

// A COPY of the real scene. The real file is only read.
export function architectureScene() {
  if (existsSync(REAL_SCENE)) return JSON.parse(readFileSync(REAL_SCENE, "utf8"))
  return sceneOf(Array.from({ length: 90 }, (_, i) => rect(`arch-${i}`, (i % 10) * 180, Math.floor(i / 10) * 100, `box ${i}`)))
}

export function makeMac(label, home, projects) {
  const root = path.join(home, label, "git_repo")
  const folders = {}
  for (const [name, diagrams] of Object.entries(projects)) {
    const folder = path.join(root, name)
    folders[name] = folder
    for (const [slug, spec] of Object.entries(diagrams)) writeDiagram(folder, slug, spec)
  }
  return { root, folders }
}

// The workspace "main" of a project folder, with the port of its fake server.
export function writePorts(folder, port) {
  const workspace = path.join(folder, ".opencode-v2", "local", "main")
  mkdirSync(workspace, { recursive: true })
  writeFileSync(path.join(workspace, "ports.env"), `OC2_ROOT=/nowhere\nOC2_UI_PORT=${port}\n`)
}

// ---- A bridge in a child process -----------------------------------------------

async function startBridge(mac, root, hubHttp, hubWs) {
  const env = { ...process.env, X_PDF_MAC_NAME: mac, X_PDF_DIAGRAM_ROOTS: root, X_PDF_HUB_HTTP: hubHttp, X_PDF_HUB_WS: hubWs, X_PDF_BRIDGE_POLL_MS: "400" }
  const child = spawn("node", ["--import", "tsx", "packages/desktop/src/main/diagrams/bridge-cli.ts"], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] })
  let output = ""
  child.stdout.on("data", (d) => (output += d))
  child.stderr.on("data", (d) => (output += d))
  const exited = new Promise((resolve) => child.once("exit", resolve))
  await until(() => output.includes("diagram bridge is running") || child.exitCode !== null, `the bridge of ${mac} starts`, 20_000)
  if (child.exitCode !== null) throw new Error(`The bridge of ${mac} stopped:\n${output}`)
  return {
    output: () => output,
    stop: async () => {
      child.kill("SIGTERM")
      await Promise.race([exited, sleep(3000)])
      if (child.exitCode === null) child.kill("SIGKILL")
    },
  }
}

// ---- Page helpers --------------------------------------------------------------

const isNoise = (text, url) => /\/files\/[0-9a-f]{64}/.test(url ?? "") || /\/sync\//.test(url ?? "") || /WebSocket|net::ERR|Failed to load resource|internal error|willReadFrequently|could not be established|connection was lost|Cannot connect/i.test(text)

async function openApp(context, base, label, problems) {
  const page = await context.newPage()
  page.on("pageerror", (error) => problems.push(`${label} pageerror: ${error.message}`))
  page.on("console", (message) => {
    if (isNoise(message.text(), message.location().url)) return
    if (message.type() === "error" || message.type() === "warning") problems.push(`${label} console ${message.type()}: ${message.text()} (${message.location().url})`)
  })
  await page.goto(`${base}/`)
  await page.waitForSelector("body[data-ready='1']", { timeout: 20_000 })
  return page
}

const folderRow = (kind, name) => `.row.diagram-folder.diagram-${kind}[data-name="${name}"]`
const diagramRow = (title) => `.row.diagram[data-name="${title}"]`

// Opens a Mac folder and a project folder when they are closed.
export async function openFolders(page, mac, project) {
  await page.waitForSelector(folderRow("mac", mac), { timeout: 20_000 })
  const macOpen = await page.getAttribute(`${folderRow("mac", mac)} .row-main`, "aria-expanded")
  if (macOpen !== "true") await page.click(`${folderRow("mac", mac)} .row-main`)
  await page.waitForSelector(folderRow("project", project), { timeout: 10_000 })
  const projectOpen = await page.getAttribute(`${folderRow("project", project)} .row-main`, "aria-expanded")
  if (projectOpen !== "true") await page.click(`${folderRow("project", project)} .row-main`)
}

export async function openDiagram(page, mac, project, title) {
  await openFolders(page, mac, project)
  await page.waitForSelector(diagramRow(title), { timeout: 20_000 })
  await page.click(`${diagramRow(title)} .row-main`)
  await page.waitForSelector(".diagram-view[data-ready='1']", { timeout: 30_000 })
  await page.waitForSelector(".diagram-view .excalidraw canvas.interactive", { timeout: 30_000 })
}

export const probe = (page, expression) => page.evaluate(`(() => { const d = window.__xPdfDiagram; return ${expression} })()`)
export const sceneIn = async (page) => JSON.parse(await probe(page, "d.sceneText()"))
const stageOf = (page) => page.getAttribute(".diagram-view", "data-stage")
const versionOf = async (page) => Number(await page.getAttribute(".diagram-view", "data-version"))
export const waitStage = (page, stage, timeout = 15_000) => page.waitForFunction((stage) => document.querySelector(".diagram-view")?.dataset.stage === stage, stage, { timeout })

async function goBack(page) {
  await page.click('[data-action="diagram-back"]')
  await page.waitForSelector(".file-list:not([hidden])", { timeout: 20_000 })
}

// A pen, mouse or touch stroke on the canvas. `points` are client coordinates.
export async function stroke(page, points, { pointerType = "pen", pointerId = 7, pressure = 0.5, stepMs = 8 } = {}) {
  await page.evaluate(
    async ({ points, pointerType, pointerId, pressure, stepMs }) => {
      const canvas = document.querySelector(".diagram-view canvas.interactive")
      const fire = (type, [x, y]) =>
        canvas.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, pointerId, pointerType, isPrimary: true, clientX: x, clientY: y, width: 1, height: 1, button: 0, buttons: type === "pointerup" ? 0 : 1, pressure: type === "pointerup" ? 0 : pressure }))
      fire("pointerdown", points[0])
      for (const point of points.slice(1)) {
        await new Promise((resolve) => setTimeout(resolve, stepMs))
        fire("pointermove", point)
      }
      fire("pointerup", points[points.length - 1])
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    },
    { points, pointerType, pointerId, pressure, stepMs },
  )
}

// Fast steps, then slow steps, then fast again: the speed that makes a simulated pressure uneven.
function speedLine(y, from, to) {
  const points = []
  let x = from
  const span = to - from
  while (x < to) {
    const t = (x - from) / span
    points.push([x, y])
    x += t < 0.3 || t > 0.7 ? 24 : 2.5
  }
  points.push([to, y])
  return points
}

// WHY the label: the radio input of the tool is hidden. The label is the button.
export async function selectFreedraw(page) {
  const button = page.locator('.diagram-view label.ToolIcon:has([data-testid="toolbar-freedraw"])')
  if ((await button.count()) > 0) await button.first().click()
  else await page.keyboard.press("p")
}

// True when this page asked for a file whose name has `part`.
// WHY not the request log of the context: the service worker loads every file of the app shell once.
const pageLoaded = (page, part) => page.evaluate((part) => performance.getEntriesByType("resource").some((entry) => entry.name.includes(part)), part)

export const canvasBox = (page) => page.evaluate(() => {
  const r = document.querySelector(".diagram-view canvas.interactive").getBoundingClientRect()
  return { x: r.left, y: r.top, w: r.width, h: r.height }
})

// The thickness of the dark line at some x positions, in CSS px, read from the static canvas.
async function lineWidths(page, y, xs) {
  return page.evaluate(
    ({ y, xs }) => {
      const canvas = document.querySelector(".diagram-view canvas.static")
      const rect = canvas.getBoundingClientRect()
      const scale = canvas.width / rect.width
      const context = canvas.getContext("2d")
      const out = []
      for (const x of xs) {
        const px = Math.round((x - rect.left) * scale)
        const cy = Math.round((y - rect.top) * scale)
        const column = context.getImageData(px, Math.max(0, cy - 60), 1, 121).data
        const dark = (i) => column[i * 4 + 3] > 128 && column[i * 4] + column[i * 4 + 1] + column[i * 4 + 2] < 330
        let at = 60
        if (!dark(at)) {
          let found = -1
          for (let d = 1; d < 40 && found < 0; d++) found = dark(60 - d) ? 60 - d : dark(60 + d) ? 60 + d : -1
          if (found < 0) {
            out.push(0)
            continue
          }
          at = found
        }
        let top = at
        let bottom = at
        while (top > 0 && dark(top - 1)) top--
        while (bottom < 120 && dark(bottom + 1)) bottom++
        out.push((bottom - top + 1) / scale)
      }
      return out
    },
    { y, xs },
  )
}

// Two fingers move apart: a pinch to zoom in.
async function pinch(page, box) {
  await page.evaluate(async (box) => {
    const target = document.querySelector(".diagram-view canvas.interactive")
    const fire = (type, id, x, y) => target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, pointerId: id, pointerType: "touch", isPrimary: id === 41, clientX: x, clientY: y, width: 20, height: 20, button: 0, buttons: type === "pointerup" ? 0 : 1, pressure: type === "pointerup" ? 0 : 0.5 }))
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
    const cx = box.x + box.w / 2
    const cy = box.y + box.h / 2
    fire("pointerdown", 41, cx - 40, cy)
    fire("pointerdown", 42, cx + 40, cy)
    for (let step = 1; step <= 12; step++) {
      await wait(20)
      fire("pointermove", 41, cx - 40 - step * 12, cy)
      fire("pointermove", 42, cx + 40 + step * 12, cy)
    }
    fire("pointerup", 41, cx - 184, cy)
    fire("pointerup", 42, cx + 184, cy)
    await wait(300)
  }, box)
}

// A tap of some fingers, twice. `fingers` is 2 or 3.
async function fingerDoubleTap(page, fingers) {
  await page.evaluate(async (fingers) => {
    const target = document.querySelector(".diagram-view canvas.interactive")
    const rect = target.getBoundingClientRect()
    const fire = (type, id, x, y) => target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, pointerId: id, pointerType: "touch", isPrimary: id === 31, clientX: x, clientY: y, width: 20, height: 20, button: 0, buttons: type === "pointerup" ? 0 : 1, pressure: type === "pointerup" ? 0 : 0.5 }))
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
    for (let tap = 0; tap < 2; tap++) {
      for (let f = 0; f < fingers; f++) fire("pointerdown", 31 + f, rect.left + 200 + f * 60, rect.top + 200)
      await wait(60)
      for (let f = 0; f < fingers; f++) fire("pointerup", 31 + f, rect.left + 200 + f * 60, rect.top + 200)
      await wait(120)
    }
  }, fingers)
}

// ---- The steps -----------------------------------------------------------------

export async function checkDiagrams(name, browser, ctx) {
  const { expect, base, hubHttp, hubWs, shotFile, withHubOff, distDir } = ctx
  const problems = []
  const foreign = []
  const requests = []
  const home = mkdtempSync(path.join(os.tmpdir(), "x-pdf-check-diagrams-"))
  const bridges = []
  const fakes = []
  const contexts = []
  const shot = async (page, label) => {
    const file = shotFile(`diagrams-${label}`)
    await page.screenshot({ path: file })
    console.log(`      screenshot ${file}`)
  }
  try {
    // 0. The scene to copy has 90 elements.
    const architecture = architectureScene()
    const archCount = architecture.elements.filter((e) => !e.isDeleted).length
    expect(archCount === 90, `${name}: 0 the scene of the architecture diagram has 90 elements`, `${archCount}`)

    // 1. Two fake Macs with their fake OpenChamber and their bridges.
    const flow = sceneOf([rect("f1", 0, 0, "one"), rect("f2", 260, 0, "two"), rect("f3", 0, 160, "three")])
    const macA = makeMac("MacAlpha", home, {
      alpha: { arch: { title: "Architecture", version: 10, scene: architecture, ageMs: 7_200_000 }, draft: { title: "Draft diagram", version: 1, drawn: false, ageMs: 86_400_000 * 3 } },
      beta: { flow: { title: "Flow", version: 4, scene: flow }, blank: { title: "Blank board", version: 2, scene: sceneOf([]), ageMs: 60_000 } },
    })
    const macB = makeMac("MacBeta", home, { gamma: { notes: { title: "Notes", version: 7, scene: sceneOf([rect("n1", 0, 0, "note")]) } } })
    // WHY one server for two projects: the server of a workspace can serve other projects.
    const fakeA2 = fakeOpenChamber("MacAlpha", [macA.folders.alpha, macA.folders.beta])
    const fakeB2 = fakeOpenChamber("MacBeta", [macB.folders.gamma])
    await fakeA2.start()
    await fakeB2.start()
    fakes.push(fakeA2, fakeB2)
    writePorts(macA.folders.alpha, fakeA2.port)
    writePorts(macB.folders.gamma, fakeB2.port)
    bridges.push(await startBridge("MacAlpha", macA.root, hubHttp, hubWs))
    bridges.push(await startBridge("MacBeta", macB.root, hubHttp, hubWs))
    const projectFlow = macA.folders.beta
    expect(true, `${name}: 1 two fake Macs and two bridges run`, `ports ${fakeA2.port} and ${fakeB2.port}`)

    // 2. Device A: an iPad context. It counts every request to a host other than the hub.
    const newContext = async (options, label) => {
      const context = await browser.newContext({ ignoreHTTPSErrors: true, ...options })
      await context.addInitScript(() => {
        window.__xPdfTest = { diagramProbe: true }
        // WHY: a synthetic pointer has no real pointer behind its id. Excalidraw captures the
        // pointer, and the browser would throw. A real stylus never meets this.
        for (const method of ["setPointerCapture", "releasePointerCapture"]) {
          const original = Element.prototype[method]
          Element.prototype[method] = function (id) {
            try {
              return original.call(this, id)
            } catch {
              return undefined
            }
          }
        }
      })
      context.on("request", (request) => {
        const url = new URL(request.url())
        requests.push(request.url())
        if (url.protocol === "data:" || url.protocol === "blob:" || url.protocol === "about:") return
        if (url.host !== new URL(base).host) foreign.push(`${label}: ${request.url()}`)
      })
      contexts.push(context)
      return context
    }
    const ipad = await newContext({ hasTouch: true, viewport: { width: 820, height: 1180 } }, "ipad")
    const a = await openApp(ipad, base, "A", problems)
    await a.waitForSelector(folderRow("mac", "MacAlpha"), { timeout: 30_000 })
    await a.waitForSelector(folderRow("mac", "MacBeta"), { timeout: 30_000 })
    const macNames = await a.$$eval(".row.diagram-folder.diagram-mac", (rows) => rows.map((row) => row.dataset.name))
    expect(macNames.join(",") === "MacAlpha,MacBeta", `${name}: 2 the list has one folder for each Mac`, macNames.join(","))
    await openFolders(a, "MacAlpha", "alpha")
    await openFolders(a, "MacAlpha", "beta")
    await openFolders(a, "MacBeta", "gamma")
    const rows = await a.$$eval(".row.diagram", (list) => list.map((row) => ({ title: row.dataset.name, text: row.textContent })))
    const titles = rows.map((row) => row.title).sort()
    expect(titles.join("|") === ["Architecture", "Blank board", "Draft diagram", "Flow", "Notes"].join("|"), `${name}: 2 each diagram has a row with its title`, titles.join("|"))
    expect(rows.every((row) => /Today|Yesterday|\d{4}/.test(row.text ?? "")), `${name}: 2 each row shows the time of the last change`, rows.map((row) => row.text).join(" // "))
    expect(!(await pageLoaded(a, "excalidraw-mount")), `${name}: 2 the list does not load Excalidraw`)
    await shot(a, "list-ipad-light")

    // 3. The bundle of the page: no Excalidraw or React in the main chunk.
    const html = readFileSync(path.join(distDir, "index.html"), "utf8")
    const mainName = /assets\/(index-[A-Za-z0-9_-]+\.js)/.exec(html)?.[1] ?? "missing"
    const main = readFileSync(path.join(distDir, "assets", mainName), "utf8")
    const markers = ["EXCALIDRAW_ASSET_PATH", "react-dom", "createRoot", "@excalidraw", "excalidraw__canvas"].filter((marker) => main.includes(marker))
    expect(markers.length === 0 && main.includes("excalidraw-mount"), `${name}: 3 the main chunk has no Excalidraw or React and loads the editor with import()`, `${mainName} ${(main.length / 1024).toFixed(0)} KB, markers ${markers.join(",") || "none"}`)

    // 4. A draft diagram is not drawn: a note, no editor.
    const draftRowText = await a.textContent(`${diagramRow("Draft diagram")}`)
    expect((draftRowText ?? "").includes(NOT_DRAWN), `${name}: 4 a draft diagram row says that it is not drawn yet`, draftRowText ?? "")
    await a.click(`${diagramRow("Draft diagram")} .row-main`)
    await a.waitForSelector(".diagram-view[data-ready='note']", { timeout: 10_000 })
    const note = await a.textContent(".diagram-note")
    expect(note === NOT_DRAWN && (await a.locator(".diagram-view .excalidraw").count()) === 0 && (await a.isDisabled('[data-action="diagram-save"]')), `${name}: 4 a draft diagram opens as a read only note`, note ?? "")
    await shot(a, "draft-note")
    await goBack(a)

    // 5. Open the architecture diagram: 90 elements, local assets only.
    await openDiagram(a, "MacAlpha", "alpha", "Architecture")
    const archScene = await sceneIn(a)
    expect(archScene.elements.length === 90, `${name}: 5 the diagram opens with 90 elements`, `${archScene.elements.length}`)
    expect(await pageLoaded(a, "excalidraw-mount"), `${name}: 5 the editor chunk loads when the diagram opens`)
    await sleep(1500)
    await shot(a, "diagram-ipad-light")
    expect((await stageOf(a)) === "none", `${name}: 5 opening a diagram makes no draft`)

    // 6. The theme follows x-pdf and never changes the stored scene.
    await a.emulateMedia({ colorScheme: "dark" })
    await a.waitForSelector('html[data-theme="dark"]', { timeout: 10_000 })
    await a.waitForSelector(".diagram-view .excalidraw.theme--dark", { timeout: 10_000 })
    await sleep(800)
    await shot(a, "diagram-ipad-dark")
    const darkScene = await sceneIn(a)
    expect(JSON.stringify(darkScene.elements) === JSON.stringify(archScene.elements) && (await stageOf(a)) === "none", `${name}: 6 dark mode changes the look and not the scene`)
    await a.emulateMedia({ colorScheme: "light" })
    await a.waitForSelector(".diagram-view .excalidraw:not(.theme--dark)", { timeout: 10_000 })
    await goBack(a)

    // 7. Even width: the pen gives an even line. A touch line (simulated pressure) is the control.
    await openDiagram(a, "MacAlpha", "beta", "Blank board")
    await selectFreedraw(a)
    const box = await canvasBox(a)
    const yPen = box.y + 300
    await stroke(a, speedLine(yPen, box.x + 100, box.x + 560), { pointerType: "pen", pressure: 0.5 })
    await waitStage(a, "editing")
    const penScene = await sceneIn(a)
    const penElement = penScene.elements.find((e) => e.type === "freedraw")
    const pressures = penElement?.pressures ?? []
    const flat = pressures.length > 3 && pressures.every((p) => p === pressures[0]) && penElement.simulatePressure === false
    expect(flat, `${name}: 7 a pen stroke has one pressure value and no simulated pressure`, `${pressures.length} points, first ${pressures[0]}, simulate ${penElement?.simulatePressure}`)
    const xs = [150, 230, 310, 380, 440, 500].map((x) => box.x + x)
    const penWidths = await lineWidths(a, yPen, xs)
    const penSpread = Math.max(...penWidths) / Math.max(0.1, Math.min(...penWidths))
    expect(Math.min(...penWidths) >= 1.5 && penSpread <= 1.2, `${name}: 7 the pen line has an even width along the stroke`, `widths ${penWidths.map((w) => w.toFixed(1)).join(", ")} px, ratio ${penSpread.toFixed(2)}`)
    await shot(a, "even-width-pen")
    // The control: the same movement with a mouse and pressure 0.5 draws a changing width in a plain Excalidraw.
    // The page never changes touch events, so a touch pointer on a Mac context shows what the hook prevents.
    const control = await newContext({ viewport: { width: 1280, height: 800 } }, "control")
    const c = await openApp(control, base, "control", problems)
    await openDiagram(c, "MacAlpha", "beta", "Blank board")
    await selectFreedraw(c)
    const cbox = await canvasBox(c)
    await stroke(c, speedLine(cbox.y + 300, cbox.x + 100, cbox.x + 560), { pointerType: "touch", pointerId: 9, pressure: 0.5 })
    const cWidths = await lineWidths(c, cbox.y + 300, [150, 230, 310, 380, 440, 500].map((x) => cbox.x + x))
    const cSpread = Math.max(...cWidths) / Math.max(0.1, Math.min(...cWidths))
    expect(cSpread > 1.3, `${name}: 7 the control stroke (touch, simulated pressure) has an uneven width, so the test can see it`, `widths ${cWidths.map((w) => w.toFixed(1)).join(", ")} px, ratio ${cSpread.toFixed(2)}`)
    await control.close()

    // 8. Undo the test line. A Back then saves a scene that equals the old one, which changes nothing.
    await probe(a, "d.undo()")
    await sleep(300)
    await goBack(a)

    // 9. Flow: one finger scrolls, the stylus draws, two fingers (double tap) undo, three fingers redo.
    await openDiagram(a, "MacAlpha", "beta", "Flow")
    await selectFreedraw(a)
    const fbox = await canvasBox(a)
    const baseCount = (await sceneIn(a)).elements.length
    const view0 = await probe(a, "d.state()")
    await stroke(a, [[fbox.x + 300, fbox.y + 700], [fbox.x + 300, fbox.y + 660], [fbox.x + 300, fbox.y + 620], [fbox.x + 300, fbox.y + 560], [fbox.x + 300, fbox.y + 500]], { pointerType: "touch", pointerId: 21, stepMs: 20 })
    await sleep(500)
    const view1 = await probe(a, "d.state()")
    const afterTouch = (await sceneIn(a)).elements.length
    expect(view0.penMode === true, `${name}: 9 pen mode is on for a touch device`)
    expect(afterTouch === baseCount && (view1.scrollX !== view0.scrollX || view1.scrollY !== view0.scrollY), `${name}: 9 one finger scrolls and does not draw`, `elements ${baseCount} -> ${afterTouch}, scroll ${view0.scrollY.toFixed(0)} -> ${view1.scrollY.toFixed(0)}`)
    await pinch(a, fbox)
    const view2 = await probe(a, "d.state()")
    expect(view2.zoom > view1.zoom * 1.3 && (await sceneIn(a)).elements.length === baseCount, `${name}: 9 two fingers zoom and do not draw`, `zoom ${view1.zoom.toFixed(2)} -> ${view2.zoom.toFixed(2)}`)
    await stroke(a, [[fbox.x + 200, fbox.y + 800], [fbox.x + 260, fbox.y + 830], [fbox.x + 330, fbox.y + 810], [fbox.x + 400, fbox.y + 850]], { pointerType: "pen", pointerId: 7 })
    await until(async () => (await sceneIn(a)).elements.length === baseCount + 1, "the stylus stroke is in the scene", 5000)
    await fingerDoubleTap(a, 2)
    await until(async () => (await sceneIn(a)).elements.length === baseCount, "two-finger double tap undoes the stroke", 6000)
    expect(true, `${name}: 9 the stylus draws and a two-finger double tap undoes`)
    await fingerDoubleTap(a, 3)
    await until(async () => (await sceneIn(a)).elements.length === baseCount + 1, "three-finger double tap redoes the stroke", 6000)
    expect(true, `${name}: 9 a three-finger double tap redoes`)

    // 10. Save: one PUT with author you and the version that the edit started from, then one picture.
    const flowBefore = fakeA2.version(projectFlow, "flow")
    const putsBefore = fakeA2.log.puts.length
    const picsBefore = fakeA2.log.pictures.length
    await waitStage(a, "editing")
    await a.click('[data-action="diagram-save"]')
    await until(() => fakeA2.log.puts.length === putsBefore + 1, "the fake OpenChamber gets the PUT", 20_000)
    await until(() => fakeA2.log.pictures.length === picsBefore + 1, "the fake OpenChamber gets the picture", 20_000)
    const put = fakeA2.log.puts.at(-1)
    expect(put.author === "you" && put.expected === flowBefore && put.sessionId === undefined && /^Saved in x-pdf on /.test(put.reason) && put.elements.length === baseCount + 1, `${name}: 10 Save sends one PUT with author you, the right expected version and no chat`, `expected ${put.expected} (was ${flowBefore}), reason "${put.reason}", elements ${put.elements.length}`)
    const picture = fakeA2.log.pictures.at(-1)
    expect(picture.version === flowBefore + 1 && picture.png === true && picture.bytes > 500, `${name}: 10 the picture goes to the new version as a PNG`, `version ${picture.version}, ${picture.bytes} bytes`)
    await waitStage(a, "none")
    await until(async () => (await versionOf(a)) === flowBefore + 1, "the view shows the new version", 10_000)
    expect(fakeA2.log.puts.length === putsBefore + 1, `${name}: 10 only one PUT was sent`)

    // 11. Device B: a Mac size context sees the new version with no reload.
    const mac = await newContext({ viewport: { width: 1280, height: 800 } }, "mac")
    const b = await openApp(mac, base, "B", problems)
    await b.emulateMedia({ colorScheme: "dark" })
    await openDiagram(b, "MacAlpha", "beta", "Flow")
    await b.evaluate(() => (window.__marker = "no reload"))
    const bScene = await sceneIn(b)
    expect(bScene.elements.length === baseCount + 1 && (await versionOf(b)) === flowBefore + 1, `${name}: 11 device B shows the saved version of device A`, `elements ${bScene.elements.length}, version ${await versionOf(b)}`)
    await sleep(800)
    await shot(b, "diagram-mac-dark")
    await b.emulateMedia({ colorScheme: "light" })
    await b.waitForSelector(".diagram-view .excalidraw:not(.theme--dark)", { timeout: 10_000 })
    await sleep(500)
    await shot(b, "diagram-mac-light")
    await selectFreedraw(a)
    await stroke(a, [[fbox.x + 500, fbox.y + 300], [fbox.x + 560, fbox.y + 330], [fbox.x + 620, fbox.y + 310]], { pointerType: "pen" })
    await waitStage(a, "editing")
    await a.click('[data-action="diagram-save"]')
    await until(async () => (await versionOf(b)) === flowBefore + 2, "device B loads the next version", 15_000)
    // WHY a second wait: the version label changes first. The scene loads a moment later.
    await until(async () => (await sceneIn(b)).elements.length === baseCount + 2, "device B shows the next scene", 15_000)
    const bScene2 = await sceneIn(b)
    expect(bScene2.elements.length === baseCount + 2 && (await b.evaluate(() => window.__marker)) === "no reload", `${name}: 11 device B shows the next version within seconds with no reload`, `elements ${bScene2.elements.length}`)
    await waitStage(a, "none")

    // 12. Clash, "Keep mine": the edit of A becomes the newest version. The other version stays in the history.
    await stroke(a, [[fbox.x + 100, fbox.y + 400], [fbox.x + 160, fbox.y + 430], [fbox.x + 220, fbox.y + 410]], { pointerType: "pen" })
    await waitStage(a, "editing")
    const mineScene = await sceneIn(a)
    const external = sceneOf([...fakeA2.scene(projectFlow, "flow").elements, rect("ext1", 600, 600, "from the tab")])
    const extVersion = fakeA2.external(projectFlow, "flow", external)
    await waitStage(a, "clash", 15_000)
    expect(await a.isVisible(".diagram-clash"), `${name}: 12 the clash bar shows when the diagram changes during an edit`)
    await shot(a, "clash-bar")
    const putsBeforeKeep = fakeA2.log.puts.length
    await a.click('[data-action="diagram-keep-mine"]')
    await until(() => fakeA2.log.puts.length === putsBeforeKeep + 1, "Keep mine sends a PUT", 20_000)
    const keepPut = fakeA2.log.puts.at(-1)
    await waitStage(a, "none", 20_000)
    const keptIds = keepPut.elements.map((e) => e.id).sort().join(",")
    expect(keepPut.expected === extVersion && keepPut.author === "you" && keptIds === mineScene.elements.map((e) => e.id).sort().join(",") && fakeA2.version(projectFlow, "flow") === extVersion + 1, `${name}: 12 Keep mine saves my scene over the new version`, `expected ${keepPut.expected} (current was ${extVersion}), now ${fakeA2.version(projectFlow, "flow")}`)

    // 13. Clash, "Load the new version": my edit goes away and no save happens.
    await stroke(a, [[fbox.x + 100, fbox.y + 600], [fbox.x + 160, fbox.y + 630], [fbox.x + 220, fbox.y + 610]], { pointerType: "pen" })
    await waitStage(a, "editing")
    const mine13 = (await sceneIn(a)).elements.filter((e) => e.type === "freedraw" && !mineScene.elements.some((old) => old.id === e.id)).map((e) => e.id)
    const ext2 = sceneOf([...fakeA2.scene(projectFlow, "flow").elements, rect("ext2", 700, 700, "second tab edit")])
    fakeA2.external(projectFlow, "flow", ext2)
    await waitStage(a, "clash", 15_000)
    const putsBeforeLoad = fakeA2.log.puts.length
    await a.click('[data-action="diagram-load-new"]')
    await waitStage(a, "none", 10_000)
    await until(async () => (await sceneIn(a)).elements.some((e) => e.id === "ext2"), "the new version is on the canvas", 10_000)
    const afterLoad = (await sceneIn(a)).elements.map((e) => e.id)
    expect(afterLoad.every((id) => !mine13.includes(id)) && fakeA2.log.puts.length === putsBeforeLoad, `${name}: 13 Load the new version drops my edit and sends no save`, `${afterLoad.length} elements`)
    await goBack(a)

    // 14. Save on leave: Back with no Save still saves.
    await openDiagram(a, "MacAlpha", "beta", "Flow")
    await selectFreedraw(a)
    const leaveBefore = fakeA2.version(projectFlow, "flow")
    const leavePuts = fakeA2.log.puts.length
    await stroke(a, [[fbox.x + 300, fbox.y + 900], [fbox.x + 360, fbox.y + 930], [fbox.x + 420, fbox.y + 910]], { pointerType: "pen" })
    await waitStage(a, "editing")
    await goBack(a)
    await until(() => fakeA2.log.puts.length === leavePuts + 1, "Back saves the edit", 20_000)
    expect(fakeA2.log.puts.at(-1).expected === leaveBefore && fakeA2.version(projectFlow, "flow") === leaveBefore + 1, `${name}: 14 leaving a diagram with an unsaved edit saves it`, `expected ${fakeA2.log.puts.at(-1).expected}`)

    // 15. The Mac that owns the diagram saves it. A save for MacBeta never reaches MacAlpha.
    await openDiagram(a, "MacBeta", "gamma", "Notes")
    await selectFreedraw(a)
    const aPutsBefore = fakeA2.log.puts.length
    const bPutsBefore = fakeB2.log.puts.length
    await stroke(a, [[fbox.x + 300, fbox.y + 300], [fbox.x + 360, fbox.y + 330], [fbox.x + 420, fbox.y + 310]], { pointerType: "pen" })
    await waitStage(a, "editing")
    await a.click('[data-action="diagram-save"]')
    await until(() => fakeB2.log.puts.length === bPutsBefore + 1, "the owning Mac gets the PUT", 20_000)
    expect(fakeB2.log.puts.at(-1).expected === 7 && fakeA2.log.puts.length === aPutsBefore, `${name}: 15 a save goes to the Mac that owns the diagram`, `MacBeta ${fakeB2.log.puts.length - bPutsBefore} PUT, MacAlpha ${fakeA2.log.puts.length - aPutsBefore} PUT`)
    await waitStage(a, "none")
    await goBack(a)

    // 16. The workspace does not run: the diagram still opens and a save waits as "Not saved yet".
    await fakeA2.stop()
    await sleep(1500)
    await openDiagram(a, "MacAlpha", "alpha", "Architecture")
    expect((await sceneIn(a)).elements.length === 90, `${name}: 16 with no OpenChamber the diagram still opens from its files`)
    await goBack(a)
    await openDiagram(a, "MacAlpha", "beta", "Flow")
    await selectFreedraw(a)
    const waitBefore = fakeA2.log.puts.length
    const waitVersion = fakeA2.version(projectFlow, "flow")
    await stroke(a, [[fbox.x + 100, fbox.y + 1000], [fbox.x + 160, fbox.y + 1030], [fbox.x + 220, fbox.y + 1010]], { pointerType: "pen" })
    await waitStage(a, "editing")
    await a.click('[data-action="diagram-save"]')
    await until(async () => /Not saved yet/.test((await a.textContent(".diagram-status")) ?? ""), "the status says Not saved yet", 15_000)
    await until(async () => /does not run/.test((await a.textContent(".diagram-status")) ?? ""), "the status names the reason", 15_000)
    await goBack(a)
    await openFolders(a, "MacAlpha", "beta")
    const rowNote = await a.textContent(`${diagramRow("Flow")} .diagram-row-note`)
    expect(rowNote === "Not saved yet", `${name}: 16 the row shows Not saved yet while OpenChamber does not run`, rowNote ?? "no note")
    await shot(a, "not-saved-yet")
    await fakeA2.start()
    // WHY the same port: the ports.env of the workspace names it.
    await until(() => fakeA2.log.puts.length === waitBefore + 1, "the save arrives when OpenChamber runs again", 30_000)
    expect(fakeA2.log.puts.at(-1).expected === waitVersion && fakeA2.version(projectFlow, "flow") === waitVersion + 1, `${name}: 16 the waiting save goes through when OpenChamber runs again`, `expected ${fakeA2.log.puts.at(-1).expected}`)
    await until(async () => (await a.locator(`${diagramRow("Flow")} .diagram-row-note`).count()) === 0, "the note goes away", 15_000)

    // 17. Offline: an edit stays on the device and saves when the device reaches the hub again.
    await openDiagram(a, "MacAlpha", "beta", "Flow")
    await selectFreedraw(a)
    const offlineVersion = fakeA2.version(projectFlow, "flow")
    const offlinePuts = fakeA2.log.puts.length
    await withHubOff(async () => {
      await ipad.setOffline(true).catch(() => undefined)
      await stroke(a, [[fbox.x + 500, fbox.y + 700], [fbox.x + 560, fbox.y + 730], [fbox.x + 620, fbox.y + 710]], { pointerType: "pen" })
      await waitStage(a, "editing")
      await a.click('[data-action="diagram-save"]')
      await until(async () => /Not saved yet/.test((await a.textContent(".diagram-status")) ?? ""), "the offline status says Not saved yet", 10_000)
      await sleep(1500)
      expect(fakeA2.log.puts.length === offlinePuts, `${name}: 17 an offline Save sends nothing yet`)
      await goBack(a)
      const offlineNote = await a.textContent(`${diagramRow("Flow")} .diagram-row-note`).catch(() => null)
      expect(offlineNote === "Not saved yet", `${name}: 17 the row shows Not saved yet while the device is offline`, `${offlineNote}`)
    })
    await ipad.setOffline(false).catch(() => undefined)
    await a.evaluate(() => window.dispatchEvent(new Event("online")))
    await until(() => fakeA2.log.puts.length === offlinePuts + 1, "the offline edit arrives after the hub is back", 60_000)
    expect(fakeA2.log.puts.at(-1).expected === offlineVersion && fakeA2.version(projectFlow, "flow") === offlineVersion + 1, `${name}: 17 the offline edit saves when the device reaches the hub again`, `expected ${fakeA2.log.puts.at(-1).expected}`)
    await until(async () => (await a.locator(`${diagramRow("Flow")} .diagram-row-note`).count()) === 0, "the offline note goes away", 20_000)

    // 17b. A diagram change redraws only the Diagrams part. WHY: a full redraw of the list closes
    // an open row menu. The full editor check found this, after a reconnect of the hub.
    await a.evaluate(() => {
      const node = document.querySelector(".trash")
      if (node) node.dataset["mark"] = "same"
    })
    const external17 = fakeA2.external(projectFlow, "flow", sceneOf([...fakeA2.scene(projectFlow, "flow").elements, rect("ext17", 700, 900, "agent")]))
    await until(async () => new RegExp(`Version ${external17}(?!\\d)`).test((await a.textContent(diagramRow("Flow"))) ?? ""), "the row shows the new version", 20_000)
    const kept17 = await a.evaluate(() => document.querySelector(".trash")?.dataset["mark"] ?? "none")
    expect(kept17 === "same", `${name}: 17b a diagram change leaves the rest of the list alone (no full redraw)`, `mark ${kept17}, version ${external17}`)

    // 18. No request left the machine for another host. The hub and the fake servers are local.
    expect(foreign.length === 0, `${name}: 18 no request went to a host other than the hub`, foreign.slice(0, 4).join(" | "))
    console.log(`      info: the page asked for ${requests.filter((url) => url.includes("/excalidraw-assets/")).length} Excalidraw font file(s) from the hub`)
    await shot(a, "list-after")
    expect(problems.length === 0, `${name}: no page error, console error or console warning`, problems.slice(0, 4).join(" | "))
  } finally {
    for (const context of new Set(contexts)) await context.close().catch(() => undefined)
    for (const bridge of bridges) await bridge.stop()
    for (const fake of fakes) await fake.stop()
    rmSync(home, { recursive: true, force: true })
  }
}
