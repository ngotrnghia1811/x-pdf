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

// The pointer of a pen on page 1. The points are fractions of the page.
// WHY three parts: step 2 looks at B while the pen of A is still down.
const penDown = (page, at, pointerId) =>
  page.evaluate(
    ({ at, pointerId }) => {
      const rect = document.querySelector('.page[data-page="1"]').getBoundingClientRect()
      window.penPoint = (f) => [rect.left + rect.width * f[0], rect.top + rect.height * f[1]]
      window.penFire = (type, f) => {
        const [x, y] = window.penPoint(f)
        document.querySelector(".scroller").dispatchEvent(
          new PointerEvent(type, { bubbles: true, cancelable: true, pointerId, pointerType: "pen", isPrimary: true, clientX: x, clientY: y, width: 1, height: 1, button: 0, buttons: type === "pointerup" ? 0 : 1, pressure: type === "pointerup" ? 0 : 0.5 }),
        )
      }
      window.penFire("pointerdown", at)
    },
    { at, pointerId },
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

async function stroke(page, y, pointerId) {
  await penDown(page, [0.2, y], pointerId)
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
    page.on("pageerror", (error) => problems.push(`${label} pageerror: ${error.message}`))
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

    expect(problems.length === 0, `${name}: no page error, console error or console warning`, problems.join(" | "))
  } catch (error) {
    report("FAIL", `${name}: the steps could not finish`, error instanceof Error ? error.message.split("\n")[0] : String(error))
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
