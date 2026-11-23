#!/usr/bin/env node
// The browser check of the sync (card check "sync" of unit 1.2).
//
// It builds the editor, starts the real hub server on test ports with a temp
// data folder, and opens two browser contexts, A and B. Each context is a
// device with its own IndexedDB. The steps run in WebKit and in Chromium.
//
// It prints one PASS, FAIL or SKIP line per step and browser. It prints PASS
// at the end only when no step failed. Screenshots go to check-logs/.

import { execFileSync, spawn } from "node:child_process"
import { createHash, X509Certificate } from "node:crypto"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { chromium, webkit } from "playwright"
import { makeTestPdf } from "../packages/editor/make-test-pdf.mjs"
import { checkSyncedItems } from "./check-sync-items.mjs"
import { checkSyncedPictures } from "./check-sync-picture.mjs"
import { checkSyncedScribble } from "./check-sync-scribble.mjs"

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const LOG_DIR = path.join(ROOT, "check-logs")
const CERT_FILE = path.join(ROOT, ".tls", "cert.pem")
const SAMPLE = path.join(LOG_DIR, "sample-4-pages.pdf")
const SAMPLE_2 = path.join(LOG_DIR, "second-sample.pdf")
// WHY these ports: the server of the user runs on 17028 and 17027, and
// check:editor uses 17048 and 17047.
const HTTPS_PORT = 17058
const HTTP_PORT = 17057
const BASE = `https://localhost:${HTTPS_PORT}`

const failures = []
const skips = []

function report(status, name, detail = "") {
  console.log(`${status.padEnd(5)} ${name}${detail ? ` - ${detail}` : ""}`)
  if (status === "FAIL") failures.push(name)
  if (status === "SKIP") skips.push(name)
}

function expect(condition, name, detail = "") {
  report(condition ? "PASS" : "FAIL", name, detail)
  return condition
}

function run(command, args) {
  return execFileSync(command, args, { cwd: ROOT, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] })
}

function portIsFree(port) {
  return new Promise((resolve) => {
    const probe = net.createServer()
    probe.once("error", () => resolve(false))
    probe.listen(port, "0.0.0.0", () => probe.close(() => resolve(true)))
  })
}

// ---- The hub server --------------------------------------------------------------

const dataDirs = []
let dataDir = ""
let server = null

async function startServer() {
  const env = { ...process.env, X_PDF_HTTPS_PORT: String(HTTPS_PORT), X_PDF_HTTP_PORT: String(HTTP_PORT), X_PDF_DATA_DIR: dataDir }
  const child = spawn("node", ["--import", "tsx", "packages/hub/src/server.ts"], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] })
  let output = ""
  child.stdout.on("data", (d) => (output += d))
  child.stderr.on("data", (d) => (output += d))
  const exited = new Promise((resolve) => child.once("exit", (code) => resolve(code)))
  const deadline = Date.now() + 20_000
  while (Date.now() < deadline) {
    if (output.includes("is running")) {
      server = { child, exited }
      return
    }
    const code = await Promise.race([exited, new Promise((r) => setTimeout(() => r(null), 100))])
    if (code !== null) throw new Error(`The server stopped with code ${code}:\n${output}`)
  }
  child.kill("SIGTERM")
  throw new Error(`The server did not start in 20 seconds:\n${output}`)
}

async function stopServer() {
  if (!server) return
  const { child, exited } = server
  server = null
  // WHY SIGTERM: the hub writes the rooms that changed before it stops.
  child.kill("SIGTERM")
  await Promise.race([exited, new Promise((r) => setTimeout(r, 5000))])
  if (child.exitCode === null) child.kill("SIGKILL")
}

function certSpkiHash() {
  const der = new X509Certificate(readFileSync(CERT_FILE)).publicKey.export({ type: "spki", format: "der" })
  return createHash("sha256").update(der).digest("base64")
}

// ---- Page helpers ----------------------------------------------------------------

const READ_PIXELS = `window.readPixels = (canvas) => {
  const copy = document.createElement("canvas")
  copy.width = canvas.width
  copy.height = canvas.height
  const ctx = copy.getContext("2d", { willReadFrequently: true })
  ctx.drawImage(canvas, 0, 0)
  return ctx.getImageData(0, 0, copy.width, copy.height).data
}
window.inkPixels = (canvas) => {
  if (!canvas || canvas.width === 0) return 0
  const data = window.readPixels(canvas)
  let n = 0
  for (let i = 3; i < data.length; i += 4) if (data[i] > 0) n += 1
  return n
}`

const isExpectedNetworkLog = (text, url) =>
  (/^Failed to load resource: the server responded with a status of 404/.test(text) && /\/files\/[0-9a-f]{64}$/.test(url)) ||
  /^WebSocket connection to 'wss:\/\/[^']+\/sync\/[^']+' failed/.test(text) ||
  /^Failed to load resource: (the network connection was lost|Could not connect to the server|net::ERR_INTERNET_DISCONNECTED)/.test(text)

// WHY: WebKit logs a cut hub file fetch as "Fetch API cannot load <url> due to access control checks."
// Playwright turns that console line into a pageerror. It splits the line at the first colon
// and drops the next character, so the name ends in "https" and the message starts with "/host".
// The check stops and cuts the test hub on purpose, and hub-sync.ts catches the fetch error.
// Accept the line only for hub file addresses (/files/ and 64 hex digits) (Q-A 2:7.4).
const isExpectedPageError = (error) =>
  /^Fetch API cannot load https?:\/{1,2}[^/\s]+\/files\/[0-9a-f]{64} due to access control checks\.$/.test(`${error.name}:${error.message}`)

const strokeCount = (page) => page.evaluate(() => Number(document.querySelector('.page[data-page="1"]')?.dataset.strokes ?? -1))

async function waitStrokes(page, wanted, timeout = 10_000) {
  try {
    await page.waitForFunction((wanted) => document.querySelector('.page[data-page="1"]')?.dataset.strokes === String(wanted), wanted, { timeout })
  } catch {
    // The caller reports the count.
  }
  return strokeCount(page)
}

const waitRendered = (page) => page.waitForSelector('.page[data-page="1"][data-rendered="1"]', { timeout: 20_000 })
const waitStatus = (page, state, scope, timeout = 15_000) =>
  page
    .waitForSelector(`${scope} .sync-status[data-state="${state}"]`, { timeout })
    .then(() => true)
    .catch(() => false)

async function rowMenu(page, rowSelector, label) {
  await page.click(`${rowSelector} .row-menu`)
  await page.click(`.menu .menu-item:text-is("${label}")`)
}

// Answers the name or yes dialog of the page (list/ask-dialog.ts). A null
// value presses the OK button with no typing.
async function answerAsk(page, value = null) {
  await page.waitForSelector(".ask-dialog[open]")
  if (value !== null) await page.fill(".ask-dialog[open] .ask-input", value)
  await page.click('.ask-dialog[open] [data-action="ok"]')
  await page.waitForSelector(".ask-dialog", { state: "detached" })
}

// The pointer of a pen on page 1, or on the page with the id `id`. The points
// are fractions of the page as shown.
// WHY three parts: step 2 looks at B while the pen of A is still down.
const penDown = (page, at, pointerId, id = null) =>
  page.evaluate(
    ({ at, pointerId, id }) => {
      const rect = document.querySelector(id ? `.page[data-page-id="${id}"]` : '.page[data-page="1"]').getBoundingClientRect()
      window.penPoint = (f) => [rect.left + rect.width * f[0], rect.top + rect.height * f[1]]
      window.penFire = (type, f) => {
        const [x, y] = window.penPoint(f)
        document.querySelector(".scroller").dispatchEvent(
          new PointerEvent(type, { bubbles: true, cancelable: true, pointerId, pointerType: "pen", isPrimary: true, clientX: x, clientY: y, width: 1, height: 1, button: 0, buttons: type === "pointerup" ? 0 : 1, pressure: type === "pointerup" ? 0 : 0.5 }),
        )
      }
      window.penFire("pointerdown", at)
    },
    { at, pointerId, id },
  )

const penMoves = (page, from, to, steps = 30) =>
  page.evaluate(
    async ({ from, to, steps }) => {
      for (let i = 1; i <= steps; i++) {
        await new Promise((r) => setTimeout(r, 16))
        if (i === 1) window.firstMoveAt = Date.now()
        window.penFire("pointermove", [from[0] + ((to[0] - from[0]) * i) / steps, from[1] + ((to[1] - from[1]) * i) / steps])
      }
    },
    { from, to, steps },
  )

const penUp = (page, at) =>
  page.evaluate(async (at) => {
    window.penFire("pointerup", at)
    window.upAt = Date.now()
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
  }, at)

async function stroke(page, y, pointerId, id = null) {
  await penDown(page, [0.2, y], pointerId, id)
  await penMoves(page, [0.2, y], [0.8, y], 12)
  await penUp(page, [0.8, y])
}

// Starts a watcher on B: the time of the first frame with remote live ink.
const watchLive = (page) =>
  page.evaluate(() => {
    window.firstLiveAt = 0
    const canvas = document.querySelector("canvas.live-ink")
    const look = () => {
      if (canvas.dataset.remote !== undefined && canvas.dataset.remote !== "0" && window.inkPixels(canvas) > 0) {
        window.firstLiveAt = Date.now()
        return
      }
      requestAnimationFrame(look)
    }
    requestAnimationFrame(look)
  })

const liveState = (page) => page.evaluate(() => {
  const canvas = document.querySelector("canvas.live-ink")
  return { remote: canvas?.dataset.remote ?? "none", pixels: window.inkPixels(canvas) }
})

const fileIdOf = (page, name) => page.evaluate((name) => document.querySelector(`.row.file[data-name="${name}"]`)?.dataset.fileId ?? null, name)


// ---- Unit 1.5 helpers ------------------------------------------------------------

const pageIds = (page) => page.$$eval(".content .page", (nodes) => nodes.sort((a, b) => Number(a.dataset.page) - Number(b.dataset.page)).map((n) => n.dataset.pageId))
const pageData = (page, id, key) => page.evaluate(([id, key]) => document.querySelector(`.page[data-page-id="${id}"]`)?.dataset[key] ?? null, [id, key])

// Opens the side panel on the Pages tab. The viewport is wide, so it stays open.
async function openPages(page) {
  const open = await page.evaluate(() => (document.querySelector(".side-panel")?.getClientRects().length ?? 0) > 0)
  if (!open) await page.click('[data-action="side-panel"]')
  await page.waitForSelector(".side-panel", { state: "visible" })
  await page.click('.tab-button[data-tab="pages"]')
  await page.waitForSelector(".pages-tab .thumb-item")
}

// The fold of the page menu that holds each entry (unit 1.6: Add page, Rotate).
const MENU_FOLD = { "add-blank": "add-page", "add-lined": "add-page", "add-grid": "add-page", "add-copy": "add-page", join: "add-page", "rotate-left": "rotate", "rotate-right": "rotate" }

async function thumbMenu(page, id, item) {
  await openPages(page)
  await page.click(`.pages-tab .thumb-item[data-page-id="${id}"] [data-action="page-menu"]`)
  const fold = MENU_FOLD[item]
  if (fold) await page.click(`.menu [data-item="${fold}"]`)
  await page.click(`.menu [data-item="${item}"]`)
}

async function goToNumber(page, number) {
  await page.click(".page-number")
  await page.fill(".page-input", String(number))
  await page.press(".page-input", "Enter")
  await page.waitForFunction((n) => document.querySelector(".page-number")?.dataset.number === String(n), number, { timeout: 3000 })
  await page.waitForTimeout(250)
}

// The center of the live ink on the live canvas, as fractions of the page `id`.
const liveCenter = (page, id) =>
  page.evaluate((id) => {
    const canvas = document.querySelector("canvas.live-ink")
    const data = window.readPixels(canvas)
    let n = 0
    let sx = 0
    let sy = 0
    for (let y = 0; y < canvas.height; y++)
      for (let x = 0; x < canvas.width; x++)
        if (data[(y * canvas.width + x) * 4 + 3] > 0) {
          n += 1
          sx += x
          sy += y
        }
    if (n === 0) return null
    const box = canvas.getBoundingClientRect()
    const rect = document.querySelector(`.page[data-page-id="${id}"]`).getBoundingClientRect()
    const dpr = canvas.width / box.width
    return { fx: (box.left + sx / n / dpr - rect.left) / rect.width, fy: (box.top + sy / n / dpr - rect.top) / rect.height, pixels: n }
  }, id)

// The alpha of the saved ink of a page at a page fraction.
const inkAlphaAt = (page, id, [fx, fy]) =>
  page.evaluate(
    ([id, fx, fy]) => {
      const canvas = document.querySelector(`.page[data-page-id="${id}"] canvas.page-ink`)
      if (!canvas || canvas.width === 0) return -1
      const data = window.readPixels(canvas)
      const cx = Math.round(fx * canvas.width)
      const cy = Math.round(fy * canvas.height)
      let best = 0
      for (let y = cy - 4; y <= cy + 4; y++) for (let x = cx - 4; x <= cx + 4; x++) if (x >= 0 && y >= 0 && x < canvas.width && y < canvas.height) best = Math.max(best, data[(y * canvas.width + x) * 4 + 3])
      return best
    },
    [id, fx, fy],
  )

// A drag with the real mouse between two pictures of the Pages tab. The mouse
// path of the drag works the same in both browsers. check-editor.mjs covers
// the long press path of the iPad.
async function mouseDragThumb(page, fromId, toId) {
  const from = await page.locator(`.pages-tab .thumb-item[data-page-id="${fromId}"]`).boundingBox()
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(from.x + from.width / 2 + 10, from.y + from.height / 2 - 10, { steps: 3 })
  const to = await page.locator(`.pages-tab .thumb-item[data-page-id="${toId}"]`).boundingBox()
  await page.mouse.move(to.x + to.width / 2, to.y + to.height * 0.25, { steps: 12 })
  await page.mouse.up()
  await page.waitForTimeout(200)
}

// True when the hub folder has the bytes of a PDF.
const hubHasBytes = (dir, sha) => existsSync(path.join(dir, "files", `${sha}.pdf`))

// ---- One browser -----------------------------------------------------------------

async function checkBrowser(name, launcher, launchOptions) {
  console.log(`\n--- ${name} ---`)
  dataDir = mkdtempSync(path.join(os.tmpdir(), "x-pdf-check-sync-"))
  dataDirs.push(dataDir)
  await startServer()
  const browser = await launcher.launch(launchOptions)
  const shot = async (page, label) => {
    const file = path.join(LOG_DIR, `sync-${name}-${label}.png`)
    await page.screenshot({ path: file })
    console.log(`      screenshot ${file}`)
  }
  const problems = []
  const open = async (label, before = async () => undefined) => {
    const context = await browser.newContext({ ignoreHTTPSErrors: true, hasTouch: true, viewport: { width: 820, height: 1180 } })
    await context.addInitScript(READ_PIXELS)
    await before(context)
    const page = await context.newPage()
    page.on("pageerror", (error) => {
      if (isExpectedPageError(error)) return
      problems.push(`${label} pageerror: ${error.message}`)
    })
    page.on("console", (message) => {
      if (isExpectedNetworkLog(message.text(), message.location().url)) return
      if (message.type() === "error" || message.type() === "warning") problems.push(`${label} console ${message.type()}: ${message.text()}`)
    })
    await page.goto(`${BASE}/`)
    await page.waitForSelector("body[data-ready='1']", { timeout: 20_000 })
    return { context, page }
  }
  const fileRow = '.row.file[data-name="sample-4-pages"]'
  try {
    // WHY a route: it cuts only the sockets of B from the hub, as when one
    // iPad leaves the home Wi-Fi. context.setOffline keeps an open socket.
    const cut = { on: false, sockets: new Set() }
    const A = await open("A")
    const B = await open("B", (context) =>
      context.routeWebSocket(/\/sync\//, (ws) => {
        if (cut.on) return void ws.close({ code: 1000, reason: "cut off" })
        ws.connectToServer()
        cut.sockets.add(ws)
        ws.onClose(() => cut.sockets.delete(ws))
      }),
    )
    const a = A.page
    const b = B.page
    await b.evaluate(() => {
      window.sawDownloading = false
      new MutationObserver(() => {
        if (document.querySelector(".row.file.downloading")) window.sawDownloading = true
      }).observe(document.body, { childList: true, subtree: true })
    })

    // 1. A adds a PDF into a group. B shows both with no reload and opens the PDF.
    await a.click('[data-action="new-group"]')
    await answerAsk(a, "Work")
    await a.click('.row.group[data-name="Work"] .row-main')
    await a.setInputFiles("input.file-input", SAMPLE)
    await a.waitForSelector(fileRow, { timeout: 15_000 })
    await b.waitForSelector('.row.group[data-name="Work"]', { timeout: 10_000 })
    await b.click('.row.group[data-name="Work"] .row-main')
    await b.waitForSelector(fileRow, { timeout: 10_000 })
    await b.waitForFunction((s) => document.querySelector(`${s} .row-detail`)?.textContent === "4 pages", fileRow, { timeout: 20_000 })
    const sawDownloading = await b.evaluate(() => window.sawDownloading)
    await b.click(`${fileRow} .row-main`)
    await waitRendered(b)
    expect(true, `${name}: 1 B shows the group and the PDF of A with no reload, downloads it and opens it`, `the row said Downloading first: ${sawDownloading}`)
    const fileId = await fileIdOf(a, "sample-4-pages")

    // 2. Both open the PDF. B shows the live stroke of A before pen up.
    await a.click(`${fileRow} .row-main`)
    await waitRendered(a)
    const synced = (await waitStatus(a, "synced", ".pdf-view")) && (await waitStatus(b, "synced", ".pdf-view"))
    expect(synced, `${name}: 2a both PDF views say Synced`)
    await watchLive(b)
    await penDown(a, [0.2, 0.3], 2)
    await penMoves(a, [0.2, 0.3], [0.8, 0.3])
    try {
      await b.waitForFunction(() => window.firstLiveAt > 0, null, { timeout: 5000 })
    } catch {
      // The step reports it.
    }
    const live = await liveState(b)
    await shot(b, "B-live-stroke")
    const firstMoveAt = await a.evaluate(() => window.firstMoveAt)
    const firstLiveAt = await b.evaluate(() => window.firstLiveAt)
    await penUp(a, [0.8, 0.3])
    const upAt = await a.evaluate(() => window.upAt)
    const seenBeforeUp = firstLiveAt > 0 && firstLiveAt < upAt
    expect(seenBeforeUp && live.pixels > 0, `${name}: 2b B shows the live stroke of A before pen up`, `live strokes ${live.remote}, live ink pixels ${live.pixels}, delay from the first move on A to the first live pixels on B ${firstLiveAt > 0 ? firstLiveAt - firstMoveAt : "none"} ms`)
    console.log(`      live stroke delay (${name}): ${firstLiveAt > 0 ? firstLiveAt - firstMoveAt : "none"} ms`)

    // 3. After pen up, B shows the saved stroke and the live stroke goes away.
    const b3 = await waitStrokes(b, 1)
    await b.waitForFunction(() => document.querySelector("canvas.live-ink")?.dataset.remote === "0", null, { timeout: 5000 }).catch(() => undefined)
    const after = await liveState(b)
    expect(b3 === 1 && after.remote === "0" && after.pixels === 0, `${name}: 3 after pen up B shows the saved stroke and no live stroke`, `strokes ${b3}, live strokes ${after.remote}, live ink pixels ${after.pixels}`)

    // 4. B draws, and A shows it.
    await stroke(b, 0.4, 3)
    const a4 = await waitStrokes(a, 2)
    expect(a4 === 2, `${name}: 4 A shows the stroke of B`, `strokes on A ${a4}`)

    // 5. Offline merge: B goes offline, both draw 2 strokes, B comes back.
    cut.on = true
    for (const ws of cut.sockets) await ws.close({ code: 1000, reason: "cut off" })
    const offline = await waitStatus(b, "offline", ".pdf-view", 5000)
    const aOnline = await waitStatus(a, "synced", ".pdf-view", 5000)
    expect(offline && aOnline, `${name}: 5a B says Offline and A stays Synced`, "the sockets of B are cut")
    await stroke(b, 0.5, 4)
    await stroke(b, 0.55, 5)
    await stroke(a, 0.6, 6)
    await stroke(a, 0.65, 7)
    await a.waitForTimeout(500)
    const apart = [await strokeCount(a), await strokeCount(b)]
    cut.on = false
    const a5 = await waitStrokes(a, 6, 20_000)
    const b5 = await waitStrokes(b, 6, 20_000)
    expect(a5 === 6 && b5 === 6, `${name}: 5b after the reconnect both show all 6 strokes`, `apart A ${apart[0]} B ${apart[1]}, after A ${a5} B ${b5}`)
    await shot(a, "A-same-strokes")
    await shot(b, "B-same-strokes")

    // 6. Undo on A removes only the last stroke of A. Undo on B never removes a stroke of A.
    await a.keyboard.press("Meta+z")
    const a6 = await waitStrokes(a, 5)
    const b6 = await waitStrokes(b, 5)
    // B drew 3 strokes. Four undos on B remove those 3 and nothing more.
    for (let i = 0; i < 4; i++) await b.keyboard.press("Meta+z")
    const b6b = await waitStrokes(b, 2)
    await b.waitForTimeout(500)
    const a6b = await waitStrokes(a, 2)
    const b6c = await strokeCount(b)
    expect(a6 === 5 && b6 === 5 && a6b === 2 && b6c === 2, `${name}: 6 undo removes only strokes of its own device`, `undo on A: A ${a6} B ${b6}, 4 undos on B: A ${a6b} B ${b6b} then ${b6c}`)

    // 7. Restart the hub, reload both. Everything stays.
    await stopServer()
    await startServer()
    await a.reload()
    await b.reload()
    for (const page of [a, b]) await page.waitForSelector("body[data-ready='1']", { timeout: 20_000 })
    await waitRendered(a)
    await waitRendered(b)
    const a7 = await waitStrokes(a, 2)
    const b7 = await waitStrokes(b, 2)
    const synced7 = (await waitStatus(a, "synced", ".pdf-view")) && (await waitStatus(b, "synced", ".pdf-view"))
    expect(a7 === 2 && b7 === 2 && synced7, `${name}: 7 after a hub restart and a reload both keep the PDF and its strokes`, `A ${a7}, B ${b7}, synced ${synced7}`)

    // 8. Empty Trash on A for a second PDF. It goes from B and from the hub.
    await a.click('[data-action="back"]')
    await b.click('[data-action="back"]')
    await a.click('.row.group[data-name="Work"] .row-main')
    await a.setInputFiles("input.file-input", SAMPLE_2)
    const row2 = '.row.file[data-name="second-sample"]'
    await a.waitForSelector(row2, { timeout: 15_000 })
    const id2 = await fileIdOf(a, "second-sample")
    const sha2 = createHash("sha256").update(readFileSync(SAMPLE_2)).digest("hex")
    await a.click(`${row2} .row-main`)
    await waitRendered(a)
    await stroke(a, 0.3, 8)
    await waitStrokes(a, 1)
    await a.click('[data-action="back"]')
    await b.waitForFunction((s) => document.querySelector(`${s} .row-detail`)?.textContent === "4 pages", row2, { timeout: 20_000 })
    const roomFile = path.join(dataDir, "rooms", `ink-${id2}.ybin`)
    const bytesFile = path.join(dataDir, "files", `${sha2}.pdf`)
    const deadline = Date.now() + 10_000
    while (Date.now() < deadline && !(existsSync(roomFile) && existsSync(bytesFile))) await new Promise((r) => setTimeout(r, 100))
    const before8 = { room: existsSync(roomFile), bytes: existsSync(bytesFile) }
    const bLocal = () => b.evaluate(async (id) => (await indexedDB.databases()).some((d) => d.name === `x-pdf-ink-${id}`), id2)
    const bInkBefore = await bLocal()
    await rowMenu(a, row2, "Delete")
    await a.click('[data-action="trash"]')
    await a.click('[data-action="empty-trash"]')
    await answerAsk(a)
    await a.waitForSelector(`.row.trashed[data-name="second-sample"]`, { state: "detached" })
    await b.waitForSelector(row2, { state: "detached", timeout: 10_000 }).catch(() => undefined)
    const end8 = Date.now() + 10_000
    while (Date.now() < end8 && (existsSync(roomFile) || existsSync(bytesFile))) await new Promise((r) => setTimeout(r, 100))
    await b.waitForTimeout(1000)
    const bRow = await b.locator(row2).count()
    const bInkAfter = await bLocal()
    const bBytes = await b.evaluate(
      (sha) =>
        new Promise((resolve) => {
          const req = indexedDB.open("x-pdf-files")
          req.onsuccess = () => {
            const get = req.result.transaction("pdfs").objectStore("pdfs").count(sha)
            get.onsuccess = () => resolve(get.result)
          }
        }),
      sha2,
    )
    const firstStays = existsSync(path.join(dataDir, "rooms", `ink-${fileId}.ybin`))
    expect(
      before8.room && before8.bytes && bRow === 0 && !existsSync(roomFile) && !existsSync(bytesFile) && bInkBefore && !bInkAfter && bBytes === 0 && firstStays,
      `${name}: 8 Empty Trash on A removes the PDF from B, from the hub folder and from the storage of B`,
      `hub before: room ${before8.room}, bytes ${before8.bytes}; after: room ${existsSync(roomFile)}, bytes ${existsSync(bytesFile)}; B row ${bRow}, B ink store ${bInkBefore} -> ${bInkAfter}, B bytes ${bBytes}; first PDF room stays ${firstStays}`,
    )
    await shot(b, "B-after-empty-trash")

    // 9. Unit 1.4: a color tag set on A shows on B (Q-A 8.4 line 1).
    await rowMenu(a, fileRow, "Color tags")
    await a.click('.menu [data-item="tag-red"]')
    await a.click('.menu [data-item="tag-purple"]')
    await a.click(".list-title")
    await b.waitForSelector(`${fileRow} .tag-dot[data-tag="purple"]`, { timeout: 10_000 }).catch(() => undefined)
    const tags9 = await b.$$eval(`${fileRow} .tag-dot`, (nodes) => nodes.map((n) => n.dataset.tag).join(","))
    expect(tags9 === "red,purple", `${name}: 9 color tags set on A show on B`, `tags on B: ${tags9 || "none"}`)

    // 10. Lock on B: the strokes of A still show on B.
    await b.click(`${fileRow} .row-main`)
    await waitRendered(b)
    await b.click('[data-action="lock"]')
    const b10 = await strokeCount(b)
    await a.click(`${fileRow} .row-main`)
    await waitRendered(a)
    await stroke(a, 0.5, 9)
    const b10b = await waitStrokes(b, b10 + 1)
    const locked10 = await b.evaluate(() => document.querySelector(".pdf-view")?.dataset.locked)
    expect(locked10 === "true" && b10b === b10 + 1, `${name}: 10 with Lock on B a stroke of A still shows on B`, `locked ${locked10}, strokes on B ${b10} -> ${b10b}`)


    // ---- Unit 1.5 ---------------------------------------------------------------

    // WHY a wide view: the side panel then sits beside the page and stays open.
    await b.click('[data-action="lock"]')
    for (const page of [a, b]) await page.setViewportSize({ width: 1180, height: 820 })
    await a.waitForTimeout(300)
    for (const page of [a, b]) await openPages(page)

    // 11. A adds a lined page and draws on it. B shows the page, the live stroke at the
    // right place, and the saved ink.
    await thumbMenu(a, "p1", "add-lined")
    await a.waitForFunction(() => document.querySelectorAll(".content .page").length === 5)
    const idsA = await pageIds(a)
    const added = idsA[1]
    await b.waitForFunction((n) => document.querySelectorAll(".content .page").length === n, 5, { timeout: 10_000 }).catch(() => undefined)
    const idsB = await pageIds(b)
    const kindB = await pageData(b, added, "kind")
    expect(idsA.join(",") === idsB.join(",") && kindB === "lined" && idsA[0] === "p1", `${name}: 11a a lined page added on A shows on B in the same place`, `A ${idsA.join(",")}, B ${idsB.join(",")}, kind on B ${kindB}`)
    await goToNumber(a, 2)
    await goToNumber(b, 2)
    await b.waitForSelector(`.page[data-page-id="${added}"][data-rendered="1"]`, { timeout: 10_000 })
    await watchLive(b)
    await penDown(a, [0.3, 0.4], 20, added)
    await penMoves(a, [0.3, 0.4], [0.7, 0.4])
    await b.waitForFunction(() => window.firstLiveAt > 0, null, { timeout: 5000 }).catch(() => undefined)
    const live11 = await liveCenter(b, added)
    await penUp(a, [0.7, 0.4])
    const saved11 = await b.waitForFunction((id) => document.querySelector(`.page[data-page-id="${id}"]`)?.dataset.strokes === "1", added, { timeout: 5000 }).then(() => true).catch(() => false)
    const ink11 = await inkAlphaAt(b, added, [0.5, 0.4])
    expect(live11 !== null && Math.abs(live11.fx - 0.5) < 0.03 && Math.abs(live11.fy - 0.4) < 0.03 && saved11 && ink11 > 200, `${name}: 11b B shows the live stroke on the added page at the right place, then the saved ink`, `live center (${live11?.fx.toFixed(3)}, ${live11?.fy.toFixed(3)}), saved ${saved11}, ink alpha ${ink11}`)

    // 12. A rotates the page. B shows it turned, with its ink.
    await thumbMenu(a, added, "rotate-right")
    const rotated = await b.waitForFunction((id) => document.querySelector(`.page[data-page-id="${id}"]`)?.dataset.rotation === "90", added, { timeout: 10_000 }).then(() => true).catch(() => false)
    const ratioB = await b.evaluate((id) => { const r = document.querySelector(`.page[data-page-id="${id}"]`).getBoundingClientRect(); return r.width / r.height }, added)
    await b.waitForSelector(`.page[data-page-id="${added}"][data-rendered="1"]`, { timeout: 10_000 })
    // The stroke at (0.5, 0.4) of the page turns to (0.6, 0.5) of the turned page.
    const turned = await inkAlphaAt(b, added, [0.6, 0.5])
    expect(rotated && ratioB > 1.3 && turned > 200, `${name}: 12 a page that A rotates shows turned on B, with its ink`, `rotation ${rotated}, ratio ${ratioB.toFixed(2)}, ink alpha at the turned place ${turned}`)

    // 13. A bookmarks the page. B shows the bookmark.
    await thumbMenu(a, added, "bookmark")
    const marked = await b.waitForFunction((id) => document.querySelector(`.page[data-page-id="${id}"]`)?.dataset.bookmarked === "true", added, { timeout: 10_000 }).then(() => true).catch(() => false)
    await b.click('.tab-button[data-tab="bookmarks"]')
    const listedB = await b.$$eval(".bookmarks-tab .bookmark-item", (nodes) => nodes.map((n) => n.dataset.pageId).join(","))
    expect(marked && listedB === added, `${name}: 13 a bookmark made on A shows on B`, `marked ${marked}, Bookmarks tab on B ${listedB}`)

    // 14. A draws on the rotated page. B shows the live stroke at the right place.
    await b.waitForSelector(`.page[data-page-id="${added}"][data-rendered="1"]`)
    await watchLive(b)
    await penDown(a, [0.3, 0.6], 21, added)
    await penMoves(a, [0.3, 0.6], [0.7, 0.6])
    await b.waitForFunction(() => window.firstLiveAt > 0, null, { timeout: 5000 }).catch(() => undefined)
    const live14 = await liveCenter(b, added)
    await penUp(a, [0.7, 0.6])
    const saved14 = await b.waitForFunction((id) => document.querySelector(`.page[data-page-id="${id}"]`)?.dataset.strokes === "2", added, { timeout: 5000 }).then(() => true).catch(() => false)
    const ink14 = await inkAlphaAt(b, added, [0.5, 0.6])
    await shot(b, "B-rotated-page-with-ink")
    expect(live14 !== null && Math.abs(live14.fx - 0.5) < 0.03 && Math.abs(live14.fy - 0.6) < 0.03 && saved14 && ink14 > 200, `${name}: 14 B shows the live stroke on the rotated page at the right place, then the saved ink`, `live center (${live14?.fx.toFixed(3)}, ${live14?.fy.toFixed(3)}), saved ${saved14}, ink alpha ${ink14}`)

    // 15. Offline merge: B moves a page while A adds a page. Both survive in the same order.
    cut.on = true
    for (const ws of cut.sockets) await ws.close({ code: 1000, reason: "cut off" })
    const offline15 = await waitStatus(b, "offline", ".pdf-view", 5000)
    await b.click('.tab-button[data-tab="pages"]')
    await thumbMenu(a, "p3", "add-blank")
    await a.waitForFunction(() => document.querySelectorAll(".content .page").length === 6)
    await mouseDragThumb(b, "p2", "p1")
    await b.waitForFunction(() => document.querySelector(".pages-tab .thumb-item")?.dataset.pageId === "p2", null, { timeout: 3000 }).catch(() => undefined)
    const apartA = (await pageIds(a)).join(",")
    const apartB = (await pageIds(b)).join(",")
    cut.on = false
    const same15 = await a.waitForFunction(async () => document.querySelectorAll(".content .page").length === 6, null, { timeout: 20_000 }).then(() => true).catch(() => false)
    await b.waitForFunction(() => document.querySelectorAll(".content .page").length === 6, null, { timeout: 20_000 }).catch(() => undefined)
    await waitStatus(b, "synced", ".pdf-view", 20_000)
    await a.waitForFunction(() => document.querySelector(".content .page")?.dataset.pageId === "p2", null, { timeout: 20_000 }).catch(() => undefined)
    const endA = await pageIds(a)
    const endB = await pageIds(b)
    const blankA = endA.find((id) => !["p1", "p2", "p3", "p4", added].includes(id))
    expect(offline15 && same15 && endA.join(",") === endB.join(",") && endA.length === 6 && endA[0] === "p2" && endA.indexOf(blankA) === endA.indexOf("p3") + 1, `${name}: 15 a page added on A and a page moved on B while B is offline both survive, in the same order`, `apart A ${apartA}, B ${apartB}, after A ${endA.join(",")}, B ${endB.join(",")}`)

    // 16. Joined pages survive Empty Trash of their source PDF. B still shows them. The hub keeps their bytes.
    const sourcePdf = makeTestPdf({ pages: [{ lines: ["Source one"] }, { lines: ["Source two"] }, { lines: ["Source three"] }] })
    const shaSource = createHash("sha256").update(sourcePdf).digest("hex")
    await a.click('[data-action="back"]')
    await a.setInputFiles("input.file-input", { name: "join-source.pdf", mimeType: "application/pdf", buffer: sourcePdf })
    const rowSource = '.row.file[data-name="join-source"]'
    await a.waitForSelector(rowSource, { timeout: 15_000 })
    await a.click(`${fileRow} .row-main`)
    await a.waitForSelector('.page[data-rendered="1"]', { timeout: 20_000 })
    await thumbMenu(a, "p1", "join")
    await a.waitForSelector(".join-dialog[open]")
    await a.click('.join-dialog .join-item:has-text("join-source")')
    await a.waitForFunction(() => document.querySelectorAll(".content .page").length === 9, null, { timeout: 5000 })
    const joinedIds = (await pageIds(a)).filter((id) => !["p1", "p2", "p3", "p4", added, blankA].includes(id))
    await b.waitForFunction((n) => document.querySelectorAll(".content .page").length === n, 9, { timeout: 10_000 }).catch(() => undefined)
    const joinedKinds = await Promise.all(joinedIds.map((id) => pageData(b, id, "kind")))
    // B downloads the bytes of the source PDF. Then the joined pages render on B.
    await goToNumber(b, 1 + (await pageIds(b)).indexOf(joinedIds[0]))
    const shownBefore = await b.waitForSelector(`.page[data-page-id="${joinedIds[0]}"][data-rendered="1"]`, { timeout: 20_000 }).then(() => true).catch(() => false)
    const hubBefore = hubHasBytes(dataDir, shaSource)
    await a.click('[data-action="back"]')
    await rowMenu(a, rowSource, "Delete")
    // WHY the test: step 8 left the Trash open, and a click on Trash toggles it.
    if (!(await a.locator('[data-action="empty-trash"]').isVisible())) await a.click('[data-action="trash"]')
    await a.click('[data-action="empty-trash"]')
    await answerAsk(a)
    await a.waitForSelector('.row.trashed[data-name="join-source"]', { state: "detached" })
    // WHY the wait: the hub cleans up after the library change. Step 8 shows it removes bytes in this time.
    await a.waitForTimeout(3000)
    const hubAfter = hubHasBytes(dataDir, shaSource)
    await b.reload()
    await b.waitForSelector("body[data-ready='1']", { timeout: 20_000 })
    await b.waitForSelector('.page[data-rendered="1"]', { timeout: 20_000 })
    await goToNumber(b, 1 + (await pageIds(b)).indexOf(joinedIds[1]))
    const shownAfter = await b.waitForSelector(`.page[data-page-id="${joinedIds[1]}"][data-rendered="1"]`, { timeout: 20_000 }).then(() => true).catch(() => false)
    const missingB = await pageData(b, joinedIds[1], "missing")
    await a.click(`${fileRow} .row-main`)
    await a.waitForSelector('.page[data-rendered="1"]', { timeout: 20_000 })
    await goToNumber(a, 1 + (await pageIds(a)).indexOf(joinedIds[2]))
    const shownA = await a.waitForSelector(`.page[data-page-id="${joinedIds[2]}"][data-rendered="1"]`, { timeout: 20_000 }).then(() => true).catch(() => false)
    expect(joinedIds.length === 3 && joinedKinds.every((k) => k === "joined") && shownBefore && hubBefore && hubAfter && shownAfter && missingB === null && shownA, `${name}: 16 after Empty Trash of the source PDF the joined pages still show on A and on B, and the hub keeps their bytes`, `joined ${joinedKinds.join(",")}, hub bytes before ${hubBefore}, after ${hubAfter}, B after a reload ${shownAfter}, A ${shownA}`)

    // 17. Unit 2.1: A makes a grid notebook. B shows it with its page kind, draws
    // on it, and A shows the stroke. The "+" on B adds a page of the same kind.
    await a.click('[data-action="back"]')
    await b.click('[data-action="back"]')
    await a.waitForSelector(".list-bar", { state: "visible" })
    await a.click('[data-action="new-notebook"]')
    await a.waitForSelector(".notebook-dialog[open]")
    await a.fill(".notebook-dialog .ask-input", "Sync notebook")
    await a.check('.notebook-dialog input[data-kind="grid"]')
    await a.click('.notebook-dialog [data-action="ok"]')
    const rowBook = '.row.file[data-name="Sync notebook"]'
    await a.waitForSelector(rowBook, { timeout: 15_000 })
    await b.waitForSelector(rowBook, { timeout: 10_000 })
    await b.waitForFunction((s) => document.querySelector(`${s} .row-detail`)?.textContent === "1 page", rowBook, { timeout: 20_000 })
    await b.click(`${rowBook} .row-main`)
    await waitRendered(b)
    await openPages(b)
    const bookTitle = await b.getAttribute('[data-action="add-page"]', "title")
    await stroke(b, 0.5, 71)
    await a.click(`${rowBook} .row-main`)
    await waitRendered(a)
    const bookSeen = await waitStrokes(a, 1)
    await b.click('[data-action="add-page"]')
    await b.waitForFunction(() => document.querySelectorAll(".content .page").length === 2, null, { timeout: 5000 })
    await a.waitForFunction(() => document.querySelectorAll(".content .page").length === 2, null, { timeout: 10_000 })
    const bookIds = await pageIds(a)
    const bookKind = await pageData(a, bookIds[1], "kind")
    expect(bookTitle === "Add a grid page at the end" && bookSeen === 1 && bookKind === "grid", `${name}: 17 a notebook of A shows on B with its page kind, B draws on it, A shows the stroke, and a "+" page on B is a grid page on A`, `title on B "${bookTitle}", strokes on A ${bookSeen}, new page on A ${bookKind}`)
    await shot(a, "17-notebook")
    await a.click('[data-action="back"]')
    await b.click('[data-action="back"]')
    await a.waitForSelector(".list-bar", { state: "visible" })

    // 18. Unit 1.6: A pins a color and B shows the pin. B removes it and A loses it.
    // A copies a page with its ink, B shows the copy with the ink, and an Undo of A
    // takes the copy away on B.
    for (const page of [a, b]) {
      await page.click(`${rowBook} .row-main`)
      await waitRendered(page)
      await page.click('[data-tool="pen"]')
    }
    // WHY only the shown pins: the hidden floating bar holds its own copy of the pins since
    // unit 4.10 (Q-A 2:8.4). Count the pins that the user sees.
    const pinsOf = (page) => page.$$eval(".pin", (nodes) => nodes.filter((n) => n.getClientRects().length > 0).map((n) => n.dataset.color))
    const pinsStart = await pinsOf(b)
    await a.click(".color-button")
    await a.waitForSelector(".color-picker", { state: "visible" })
    const pinColor = await a.$$eval(".color-cell", (nodes, pins) => nodes.map((n) => n.dataset.color).find((c) => !pins.includes(c)), pinsStart)
    await a.click(`.color-cell[data-color="${pinColor}"]`)
    await a.click(".color-pin")
    await a.keyboard.press("Escape")
    const pinSeen = await b.waitForSelector(`.pin[data-color="${pinColor}"]`, { timeout: 10_000 }).then(() => true).catch(() => false)
    const pinsB = await pinsOf(b)
    expect(pinsStart.length === 6 && pinSeen && pinsB.length === 7 && pinsB.at(-1) === pinColor, `${name}: 18a a color that A pins shows as a pin on B`, `pins on B ${pinsStart.length} -> ${pinsB.length}, new pin ${pinColor}`)
    await b.click(`.pin[data-color="${pinColor}"]`, { button: "right" })
    const pinGone = await a.waitForFunction((c) => !document.querySelector(`.pin[data-color="${c}"]`), pinColor, { timeout: 10_000 }).then(() => true).catch(() => false)
    expect(pinGone && (await pinsOf(a)).join() === pinsStart.join(), `${name}: 18b a pin that B removes goes from A too`, `pins on A ${(await pinsOf(a)).length}`)
    await openPages(a)
    await openPages(b)
    await stroke(a, 0.3, 81)
    const base18 = await waitStrokes(b, 2)
    await thumbMenu(a, "p1", "add-copy")
    await a.waitForFunction(() => document.querySelectorAll(".content .page").length === 3)
    await b.waitForFunction(() => document.querySelectorAll(".content .page").length === 3, null, { timeout: 10_000 }).catch(() => undefined)
    const idsA18 = await pageIds(a)
    const idsB18 = await pageIds(b)
    const copyId = idsA18[1]
    const copySeen = await b.waitForFunction((id) => document.querySelector(`.page[data-page-id="${id}"]`)?.dataset.strokes === "2", copyId, { timeout: 10_000 }).then(() => true).catch(() => false)
    await goToNumber(b, 2)
    await b.waitForSelector(`.page[data-page-id="${copyId}"][data-rendered="1"]`, { timeout: 10_000 })
    const inkCopy = [await inkAlphaAt(b, copyId, [0.5, 0.3]), await inkAlphaAt(b, copyId, [0.5, 0.5])]
    expect(base18 === 2 && idsA18.join() === idsB18.join() && idsA18[0] === "p1" && copySeen && inkCopy[0] > 200 && inkCopy[1] > 200, `${name}: 18c a page that A copies shows on B right after the page, with its 2 strokes`, `A ${idsA18.join()}, B ${idsB18.join()}, strokes on the copy seen ${copySeen}, ink alpha ${inkCopy}`)
    await a.click('[data-action="undo"]')
    const copyGone = await b.waitForFunction(() => document.querySelectorAll(".content .page").length === 2, null, { timeout: 10_000 }).then(() => true).catch(() => false)
    const strokesAfter = await b.evaluate(() => Number(document.querySelector('.page[data-page-id="p1"]')?.dataset.strokes ?? -1))
    expect(copyGone && strokesAfter === 2, `${name}: 18d an Undo on A takes the copy away on B and keeps the ink of page 1`, `pages on B ${await b.evaluate(() => document.querySelectorAll(".content .page").length)}, strokes on page 1 ${strokesAfter}`)
    await a.click('[data-action="back"]')
    await b.click('[data-action="back"]')

    // 19. Unit 2.2: A moves a selected stroke with the lasso. During the drag B shows no
    // change. After pen up B shows the moved stroke and the old one is gone. An Undo on
    // A brings it back on B. Then A draws a box with a hold: B shows the clean box live
    // during the hold, and after pen up. An Undo on A takes it away on B.
    for (const page of [a, b]) {
      await page.click(`${rowBook} .row-main`)
      await waitRendered(page)
      await page.click('[data-tool="pen"]')
      // WHY: the view keeps its place, and step 18 left it on page 2.
      await goToNumber(page, 1)
      await page.waitForSelector('.page[data-page-id="p1"][data-rendered="1"]', { timeout: 10_000 })
    }
    const waitFor = async (check, timeout = 8000) => {
      const end = Date.now() + timeout
      while (Date.now() < end) {
        if (await check()) return true
        await new Promise((r) => setTimeout(r, 100))
      }
      return false
    }
    // The pen on A along a path of page fractions, 12 ms between the points.
    const penPath = (page, points) =>
      page.evaluate(async (points) => {
        for (const point of points) {
          await new Promise((r) => setTimeout(r, 12))
          window.penFire("pointermove", point)
        }
      }, points)
    const alphaOf = (page, point) => inkAlphaAt(page, "p1", point)
    const liveGap = (page) =>
      page.evaluate(() => {
        const canvas = document.querySelector("canvas.live-ink")
        const data = window.readPixels(canvas)
        let minX = canvas.width
        let minY = canvas.height
        let maxX = -1
        let maxY = -1
        for (let y = 0; y < canvas.height; y++)
          for (let x = 0; x < canvas.width; x++)
            if (data[(y * canvas.width + x) * 4 + 3] > 100) {
              if (x < minX) minX = x
              if (x > maxX) maxX = x
              if (y < minY) minY = y
              if (y > maxY) maxY = y
            }
        if (maxX < 0) return null
        let worst = 0
        for (const [cx, cy] of [[minX, minY], [maxX, minY], [maxX, maxY], [minX, maxY]]) {
          let best = 99
          for (let y = cy - 30; y <= cy + 30; y++)
            for (let x = cx - 30; x <= cx + 30; x++) if (x >= 0 && y >= 0 && x < canvas.width && y < canvas.height && data[(y * canvas.width + x) * 4 + 3] > 100) best = Math.min(best, Math.hypot(x - cx, y - cy))
          worst = Math.max(worst, best)
        }
        return { worst, width: maxX - minX, height: maxY - minY }
      })
    const boxOn = (page) => page.evaluate(() => { const el = document.querySelector(".lasso-box"); return el && el.getClientRects().length > 0 ? Number(el.dataset.count) : 0 })
    const shapesOn = (page) => pageData(page, "p1", "shapes")
    const strokesOn = async (page) => Number((await pageData(page, "p1", "strokes")) ?? -1)

    // A draws a V (a stroke with a box in both directions) at the lower middle of page 1.
    const base19 = await strokesOn(a)
    await penDown(a, [0.3, 0.65], 191)
    await penPath(a, [[0.35, 0.68], [0.4, 0.71], [0.45, 0.74], [0.5, 0.75], [0.55, 0.74], [0.6, 0.71], [0.65, 0.68], [0.7, 0.65]])
    await penUp(a, [0.7, 0.65])
    const vSeen = await waitFor(async () => (await strokesOn(b)) === base19 + 1)
    // WHY the real sample: the center line now reaches the tip without outline shrinkage.
    const apexOld = [0.5, 0.75]
    const apexNew = [0.5, 0.65]
    const aOld = await waitFor(async () => (await alphaOf(b, apexOld)) > 200)
    // A selects the V with the lasso.
    await a.click('[data-tool="lasso"]')
    await penDown(a, [0.22, 0.6], 192)
    await penPath(a, [[0.5, 0.6], [0.78, 0.6], [0.78, 0.8], [0.5, 0.8], [0.22, 0.8], [0.22, 0.65]])
    await penUp(a, [0.22, 0.62])
    const picked19 = await waitFor(async () => (await boxOn(a)) === 1, 4000)
    const bNoBox = (await boxOn(b)) === 0

    // The drag: from the middle of the box, up by 0.1 of the page.
    await penDown(a, [0.5, 0.7], 193)
    await penPath(a, [[0.5, 0.68], [0.5, 0.64], [0.5, 0.6]])
    await b.waitForTimeout(700)
    const during = { old: await alphaOf(b, apexOld), now: await alphaOf(b, apexNew), strokes: await strokesOn(b) }
    const aDuring = { strokes: await strokesOn(a), old: await alphaOf(a, apexOld) }
    await penUp(a, [0.5, 0.6])
    const movedOnB = await waitFor(async () => (await alphaOf(b, apexOld)) === 0 && (await alphaOf(b, apexNew)) > 200)
    const after19 = { old: await alphaOf(b, apexOld), now: await alphaOf(b, apexNew), strokes: await strokesOn(b), strokesA: await strokesOn(a) }
    await shot(b, "19-lasso-moved")
    expect(vSeen && aOld && picked19 && bNoBox && during.old > 200 && during.now === 0 && during.strokes === base19 + 1 && aDuring.strokes === base19 + 1 && aDuring.old === 0, `${name}: 19a during the drag of the lasso B shows no change (the selection stays on A)`, `V seen ${vSeen}, B selection box ${!bNoBox}, during the drag on B: old place ${during.old}, new place ${during.now}, strokes ${during.strokes}`)
    expect(movedOnB && after19.strokes === base19 + 1 && after19.strokesA === base19 + 1, `${name}: 19b after pen up B shows the moved stroke and the old one is gone`, `B old place ${after19.old}, new place ${after19.now}, strokes B ${after19.strokes}, A ${after19.strokesA}`)
    await a.click('[data-action="undo"]')
    const backOnB = await waitFor(async () => (await alphaOf(b, apexOld)) > 200 && (await alphaOf(b, apexNew)) === 0)
    expect(backOnB && (await strokesOn(b)) === base19 + 1, `${name}: 19c an Undo of the move on A puts the stroke back on B`, `old place ${await alphaOf(b, apexOld)}, new place ${await alphaOf(b, apexNew)}`)

    // A draws a rough box with a hold. B shows the clean box during the hold.
    await a.click('[data-tool="pen"]')
    const box19 = (() => {
      const jitter = (i) => 0.0015 * Math.sin(i * 1.7) + 0.0008 * Math.cos(i * 0.9)
      const corners = [[0.3, 0.1], [0.7, 0.1], [0.7, 0.2], [0.3, 0.2], [0.3, 0.115]]
      const points = []
      for (let side = 0; side < 4; side++)
        for (let i = 1; i <= 10; i++) {
          const t = i / 10
          const at = side * 10 + i
          points.push([corners[side][0] + (corners[side + 1][0] - corners[side][0]) * t + jitter(at), corners[side][1] + (corners[side + 1][1] - corners[side][1]) * t + jitter(at + 5)])
        }
      return points
    })()
    const shapesBefore19 = await shapesOn(b)
    await penDown(a, [0.3, 0.1], 194)
    await penPath(a, box19)
    const roughGap = await waitFor(async () => (await liveGap(b)) !== null, 3000).then(async () => liveGap(b))
    await a.waitForTimeout(700)
    const sharpLive = await waitFor(async () => { const g = await liveGap(b); return g !== null && g.worst <= 2.6 }, 4000)
    const cleanGap = await liveGap(b)
    await shot(b, "19-hold-live")
    expect(roughGap !== null && roughGap.worst > cleanGap.worst && sharpLive, `${name}: 19d during the hold B shows the clean box (sharp corners) on the live layer`, `corner gap on B: rough ${roughGap?.worst.toFixed(1)} px, after the hold ${cleanGap?.worst.toFixed(1)} px`)
    await penUp(a, [0.3, 0.115])
    const shapeOnB = await waitFor(async () => (await shapesOn(b)) === (shapesBefore19 ? `${shapesBefore19},box` : "box"))
    const liveGone = await b.waitForFunction(() => document.querySelector("canvas.live-ink")?.dataset.remote === "0", null, { timeout: 5000 }).then(() => true).catch(() => false)
    expect(shapeOnB && liveGone && (await strokesOn(b)) === base19 + 2, `${name}: 19e after pen up B shows the saved clean box and no live stroke`, `shapes on B "${await shapesOn(b)}", strokes ${await strokesOn(b)}, live strokes gone ${liveGone}`)
    await a.click('[data-action="undo"]')
    const boxGone = await waitFor(async () => (await shapesOn(b)) === shapesBefore19 && (await strokesOn(b)) === base19 + 1)
    expect(boxGone, `${name}: 19f an Undo of the box on A takes it away on B`, `shapes on B "${await shapesOn(b)}", strokes ${await strokesOn(b)}`)
    await checkSyncedItems(name, a, b, shot, { expect, cut, waitStatus })
    await checkSyncedPictures(name, a, b, shot, { expect, cut, waitStatus, rowMenu, answerAsk, hubDataDir: () => dataDir })
    await checkSyncedScribble(name, a, b, shot, { expect })

    expect(problems.length === 0, `${name}: no page error, console error or console warning`, problems.join(" | "))
  } catch (error) {
    report("FAIL", `${name}: the steps could not finish`, error instanceof Error ? error.message.split("\n").slice(0, 3).join(" ") : String(error))
  } finally {
    await browser.close()
    await stopServer()
  }
}

// ---- Main ------------------------------------------------------------------------

try {
  mkdirSync(LOG_DIR, { recursive: true })
  console.log("--- setup ---")
  run("node", ["--import", "tsx", "packages/hub/src/make-cert.ts", "--ensure"])
  report("PASS", "certificate exists and fits this Mac")
  run("pnpm", ["--filter", "@x-pdf/editor", "build"])
  report("PASS", "editor build")
  run("node", ["packages/editor/make-sample-pdf.mjs", SAMPLE])
  // WHY a comment after the end: other bytes give another SHA-256, and
  // pdf.js reads the file the same way.
  writeFileSync(SAMPLE_2, Buffer.concat([readFileSync(SAMPLE), Buffer.from("\n% x-pdf second sample\n")]))
  report("PASS", "two sample PDFs", `${SAMPLE}, ${SAMPLE_2}`)
  for (const port of [HTTPS_PORT, HTTP_PORT]) {
    if (!expect(await portIsFree(port), `port ${port} is free`)) throw new Error(`Port ${port} is in use. Stop the other server first.`)
  }
  await checkBrowser("webkit", webkit, {})
  await checkBrowser("chromium", chromium, { args: [`--ignore-certificate-errors-spki-list=${certSpkiHash()}`] })
} catch (error) {
  report("FAIL", "the check could not finish", error instanceof Error ? error.message : String(error))
} finally {
  await stopServer()
  for (const dir of dataDirs) rmSync(dir, { recursive: true, force: true })
}

console.log("")
if (skips.length > 0) console.log(`${skips.length} step(s) skipped: ${skips.join("; ")}`)
if (failures.length > 0) {
  console.log(`FAIL: ${failures.length} step(s) failed: ${failures.join("; ")}`)
  process.exit(1)
}
console.log("PASS")
