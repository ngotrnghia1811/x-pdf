#!/usr/bin/env node
// The browser check of the editor page (card check "browser" of unit 1.1).
//
// It makes sure that the certificate exists, builds the editor, makes a
// sample PDF, starts the real hub server on test ports in a child process,
// and runs the steps in WebKit (the engine of Safari) and in Chromium. Each
// browser gets a new profile, so each one starts with an empty library.
//
// It prints one PASS, FAIL or SKIP line per step and browser. It prints PASS
// at the end only when no step failed. A SKIP is not a pass of that step.
// Screenshots go to check-logs/ (git ignores it).
//
// The hub keeps its rooms and files in a new temp folder for each browser
// (X_PDF_DATA_DIR), so each browser starts with an empty library, and the
// data of the user stays untouched.

import { execFileSync, spawn } from "node:child_process"
import { createHash, X509Certificate } from "node:crypto"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs"
import https from "node:https"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { chromium, webkit } from "playwright"

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const LOG_DIR = path.join(ROOT, "check-logs")
const CA_FILE = path.join(ROOT, ".tls", "ca.pem")
const CERT_FILE = path.join(ROOT, ".tls", "cert.pem")
const DIST_DIR = path.join(ROOT, "packages", "editor", "dist")
const SAMPLE = path.join(LOG_DIR, "sample-4-pages.pdf")
// WHY other ports: a server for the iPads can run on 17028 and 17027.
const HTTPS_PORT = 17048
const HTTP_PORT = 17047
const BASE = `https://localhost:${HTTPS_PORT}`
// The wait of a double tap (450 ms) plus a margin.
const TAP_WAIT_MS = 700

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

// GET over HTTPS. It trusts the mkcert CA only.
function httpsGet(pathname) {
  return new Promise((resolve, reject) => {
    https
      .get({ host: "localhost", port: HTTPS_PORT, path: pathname, ca: readFileSync(CA_FILE) }, (res) => {
        const chunks = []
        res.on("data", (c) => chunks.push(c))
        res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }))
      })
      .on("error", reject)
  })
}

const dataDirs = []
let dataDir = ""

function newDataDir() {
  dataDir = mkdtempSync(path.join(os.tmpdir(), "x-pdf-check-editor-"))
  dataDirs.push(dataDir)
}

async function startServer() {
  const env = { ...process.env, X_PDF_HTTPS_PORT: String(HTTPS_PORT), X_PDF_HTTP_PORT: String(HTTP_PORT), X_PDF_DATA_DIR: dataDir }
  const child = spawn("node", ["--import", "tsx", "packages/hub/src/server.ts"], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] })
  let output = ""
  child.stdout.on("data", (d) => (output += d))
  child.stderr.on("data", (d) => (output += d))
  const exited = new Promise((resolve) => child.once("exit", (code) => resolve(code)))
  const deadline = Date.now() + 20_000
  while (Date.now() < deadline) {
    if (output.includes("is running")) return { child, exited, output: () => output }
    const code = await Promise.race([exited, new Promise((r) => setTimeout(() => r(null), 100))])
    if (code !== null) throw new Error(`The server stopped with code ${code}:\n${output}`)
  }
  child.kill("SIGTERM")
  throw new Error(`The server did not start in 20 seconds:\n${output}`)
}

// WHY: Chromium does not register a service worker on a page with a
// certificate error, and this Mac does not trust the mkcert CA. This flag
// trusts only the public key of the test certificate (.tls/cert.pem).
function certSpkiHash() {
  const der = new X509Certificate(readFileSync(CERT_FILE)).publicKey.export({ type: "spki", format: "der" })
  return createHash("sha256").update(der).digest("base64")
}

// ---- Page helpers ----------------------------------------------------------------

const strokeCount = (page, n = 1) => page.evaluate((n) => Number(document.querySelector(`.page[data-page="${n}"]`)?.dataset.strokes ?? -1), n)

// Waits until the stroke count of page 1 is the wanted number.
async function waitStrokes(page, wanted, timeout = 3000) {
  try {
    await page.waitForFunction((wanted) => document.querySelector('.page[data-page="1"]')?.dataset.strokes === String(wanted), wanted, { timeout })
  } catch {
    // The caller reports the count.
  }
  return strokeCount(page)
}

// A synthetic drag of Pointer Events from (fx0, fy0) to (fx1, fy1), in
// fractions of page 1. The pause between moves lets the page draw frames.
// WHY a size: the page takes a contact of 1 px or less as the stylus (R32).
// A finger is about 50 px. A touch drag is a finger unless `size` says so.
// `stylusTouch` sends a Touch with touchType "stylus" after the pointerdown.
const drag = (page, { pointerType, pointerId = 1, from, to, steps = 20, size, stylusTouch = false }) =>
  page.evaluate(
    async ({ pointerType, pointerId, from, to, steps, size, stylusTouch }) => {
      const scroller = document.querySelector(".scroller")
      const rect = document.querySelector('.page[data-page="1"]').getBoundingClientRect()
      const at = (f) => [rect.left + rect.width * f[0], rect.top + rect.height * f[1]]
      const side = size ?? (pointerType === "touch" ? 50 : 1)
      const fire = (type, [x, y]) =>
        scroller.dispatchEvent(
          new PointerEvent(type, { bubbles: true, cancelable: true, pointerId, pointerType, isPrimary: true, clientX: x, clientY: y, width: side, height: side, button: 0, buttons: type === "pointerup" ? 0 : 1, pressure: type === "pointerup" ? 0 : 0.5 }),
        )
      fire("pointerdown", at(from))
      if (stylusTouch) {
        const [x, y] = at(from)
        // WHY defineProperty: Chromium drops touchType from the Touch constructor.
        const touch = new Touch({ identifier: pointerId, target: scroller, clientX: x, clientY: y, radiusX: 0, radiusY: 0 })
        Object.defineProperty(touch, "touchType", { value: "stylus" })
        scroller.dispatchEvent(new TouchEvent("touchstart", { bubbles: true, cancelable: true, touches: [touch], targetTouches: [touch], changedTouches: [touch] }))
      }
      for (let i = 1; i <= steps; i++) {
        await new Promise((r) => setTimeout(r, 8))
        fire("pointermove", at([from[0] + ((to[0] - from[0]) * i) / steps, from[1] + ((to[1] - from[1]) * i) / steps]))
      }
      fire("pointerup", at(to))
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    },
    { pointerType, pointerId, from, to, steps, size, stylusTouch },
  )

// A two-finger tap made of touch Pointer Events. Desktop WebKit cannot make
// Touch objects, but it can make PointerEvents of type "touch".
const twoFingerTaps = (page, count) =>
  page.evaluate(async (count) => {
    const scroller = document.querySelector(".scroller")
    const rect = scroller.getBoundingClientRect()
    const fire = (type, id, x) =>
      scroller.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: id, pointerType: "touch", isPrimary: id === 11, clientX: x, clientY: rect.top + 300, width: 50, height: 50, buttons: type === "pointerup" ? 0 : 1 }))
    for (let i = 0; i < count; i++) {
      fire("pointerdown", 11, rect.left + 200)
      fire("pointerdown", 12, rect.left + 300)
      await new Promise((r) => setTimeout(r, 60))
      fire("pointerup", 11, rect.left + 200)
      fire("pointerup", 12, rect.left + 300)
      if (i < count - 1) await new Promise((r) => setTimeout(r, 150))
    }
  }, count)

// WHY a copy: a readback of the canvas of the page makes Chromium print a
// warning about willReadFrequently. The check reads a copy instead, so a
// warning of the page itself still shows.
const READ_PIXELS = `window.readPixels = (canvas) => {
  const copy = document.createElement("canvas")
  copy.width = canvas.width
  copy.height = canvas.height
  const ctx = copy.getContext("2d", { willReadFrequently: true })
  ctx.drawImage(canvas, 0, 0)
  return ctx.getImageData(0, 0, copy.width, copy.height).data
}`

// The ink of page 1: the count of ink pixels, the center of the ink as a
// fraction of the page, and the alpha at some page fractions.
const inkInfo = (page, probes = []) =>
  page.evaluate((probes) => {
    const canvas = document.querySelector('.page[data-page="1"] canvas.page-ink')
    if (!canvas || canvas.width === 0) return { pixels: 0, cx: 0, cy: 0, probes: [] }
    const data = window.readPixels(canvas)
    let pixels = 0
    let sx = 0
    let sy = 0
    for (let y = 0; y < canvas.height; y++) {
      for (let x = 0; x < canvas.width; x++) {
        if (data[(y * canvas.width + x) * 4 + 3] > 0) {
          pixels += 1
          sx += x
          sy += y
        }
      }
    }
    // The highest alpha in a box of 9 x 9 pixels around each probe.
    const alphaAt = ([fx, fy]) => {
      const cx = Math.round(fx * canvas.width)
      const cy = Math.round(fy * canvas.height)
      let best = 0
      for (let y = cy - 4; y <= cy + 4; y++) for (let x = cx - 4; x <= cx + 4; x++) if (x >= 0 && y >= 0 && x < canvas.width && y < canvas.height) best = Math.max(best, data[(y * canvas.width + x) * 4 + 3])
      return best
    }
    return { pixels, cx: pixels ? sx / pixels / canvas.width : 0, cy: pixels ? sy / pixels / canvas.height : 0, probes: probes.map(alphaAt) }
  }, probes)

// Dark pixels of the PDF canvas of a page.
const pdfDark = (page, n) =>
  page.evaluate((n) => {
    const canvas = document.querySelector(`.page[data-page="${n}"] canvas.page-pdf`)
    if (!canvas || canvas.width === 0) return 0
    const data = window.readPixels(canvas)
    let dark = 0
    for (let i = 0; i < data.length; i += 4) if (data[i] < 160 && data[i + 1] < 160 && data[i + 2] < 180) dark += 1
    return dark
  }, n)

const isExpectedNetworkLog = (text, url) =>
  (/^Failed to load resource: the server responded with a status of 404/.test(text) && /\/files\/[0-9a-f]{64}$/.test(url)) || /^WebSocket connection to 'wss:\/\/[^']+\/sync\/[^']+' failed/.test(text)

const waitRendered = (page) => page.waitForSelector('.page[data-page="1"][data-rendered="1"]', { timeout: 20_000 })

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

const fileRow = '.row.file[data-name="sample-4-pages"]'
const depthOf = (page, selector) => page.evaluate((s) => document.querySelector(s)?.style.getPropertyValue("--depth") ?? null, selector)

// ---- One browser -----------------------------------------------------------------

async function checkBrowser(name, launcher, launchOptions) {
  console.log(`\n--- ${name} ---`)
  const browser = await launcher.launch(launchOptions)
  const shot = async (page, label) => {
    const file = path.join(LOG_DIR, `editor-${name}-${label}.png`)
    await page.screenshot({ path: file })
    console.log(`      screenshot ${file}`)
  }
  try {
    const context = await browser.newContext({ ignoreHTTPSErrors: true, hasTouch: true, viewport: { width: 820, height: 1180 } })
    await context.addInitScript(READ_PIXELS)
    const page = await context.newPage()
    const problems = []
    page.on("pageerror", (error) => problems.push(`pageerror: ${error.message}`))
    // True while the failed offline load of WebKit can still log its error.
    let offlineAttempt = false
    page.on("console", (message) => {
      if (offlineAttempt && message.text().includes("WebKit encountered an internal error")) return
      // WHY: the browser itself logs these network results. The page does not.
      // - A 404 of /files/<sha256> is the answer "the hub does not have it".
      // - A failed socket of /sync/ comes from step 12, which stops the hub.
      if (isExpectedNetworkLog(message.text(), message.location().url)) return
      if (message.type() === "error" || message.type() === "warning") problems.push(`console ${message.type()}: ${message.text()} (${message.location().url})`)
    })

    // 1. Open the app.
    await page.goto(`${BASE}/`)
    await page.waitForSelector("body[data-ready='1']", { timeout: 20_000 })
    expect((await page.locator(".row.file, .row.group").count()) === 0, `${name}: 1 the file list is empty`)

    // 2. The group Work and the subgroup 2026.
    await page.click('[data-action="new-group"]')
    await answerAsk(page, "Work")
    await rowMenu(page, '.row.group[data-name="Work"]', "New subgroup")
    await answerAsk(page, "2026")
    await page.waitForSelector('.row.group[data-name="2026"]')
    expect((await depthOf(page, '.row.group[data-name="2026"]')) === "1", `${name}: 2 groups Work and Work/2026 exist`)

    // 3. Add the sample PDF and move it into Work/2026.
    await page.setInputFiles("input.file-input", SAMPLE)
    await page.waitForSelector(fileRow, { timeout: 15_000 })
    await rowMenu(page, fileRow, "Move to group")
    await page.click('.menu .menu-item:text-is("Work/2026")')
    // A tap on the group opens it, so its PDFs show.
    await page.click('.row.group[data-name="2026"] .row-main')
    await page.waitForFunction((s) => document.querySelector(s)?.style.getPropertyValue("--depth") === "2", fileRow)
    const pages = await page.textContent(`${fileRow} .row-detail`)
    expect((await depthOf(page, fileRow)) === "2" && pages === "4 pages", `${name}: 3 the PDF is added and moved into Work/2026`, `${pages}`)
    await shot(page, "1-file-list")

    // 4. Open it.
    await page.click(`${fileRow} .row-main`)
    await waitRendered(page)
    const dark1 = await pdfDark(page, 1)
    const rendered = await page.locator('.page[data-rendered="1"]').count()
    expect(dark1 > 1000 && rendered >= 2, `${name}: 4 the visible pages render content`, `${dark1} dark pixels on page 1, ${rendered} pages rendered`)

    // 5. Two pen strokes and one highlighter stroke.
    expect((await strokeCount(page)) === 0, `${name}: 5a no stroke before drawing`)
    await drag(page, { pointerType: "pen", pointerId: 2, from: [0.2, 0.25], to: [0.8, 0.25] })
    await drag(page, { pointerType: "pen", pointerId: 3, from: [0.2, 0.35], to: [0.8, 0.35] })
    await page.click('[data-tool="highlighter"]')
    await drag(page, { pointerType: "pen", pointerId: 4, from: [0.2, 0.45], to: [0.8, 0.45] })
    const after5 = await waitStrokes(page, 3)
    const ink5 = await inkInfo(page, [[0.5, 0.25], [0.5, 0.35], [0.5, 0.45], [0.5, 0.8]])
    expect(after5 === 3, `${name}: 5b the stroke count is 3`, `count ${after5}`)
    expect(ink5.probes[0] > 200 && ink5.probes[1] > 200 && ink5.probes[2] > 40 && ink5.probes[2] < 160 && ink5.probes[3] === 0, `${name}: 5c ink shows where the strokes go`, `alpha pen ${ink5.probes[0]}, ${ink5.probes[1]}, highlighter ${ink5.probes[2]}, blank ${ink5.probes[3]}`)
    await shot(page, "2-pen-and-highlighter")

    // 6. A touch drag draws nothing. It scrolls.
    const top6 = await page.evaluate(() => document.querySelector(".scroller").scrollTop)
    await drag(page, { pointerType: "touch", pointerId: 5, from: [0.5, 0.6], to: [0.5, 0.45] })
    const after6 = await strokeCount(page)
    const top6b = await page.evaluate(() => document.querySelector(".scroller").scrollTop)
    expect(after6 === 3 && top6b > top6 + 50, `${name}: 6 a touch drag draws nothing and scrolls`, `count ${after6}, scrollTop ${top6} -> ${top6b}`)
    await page.evaluate(() => (document.querySelector(".scroller").scrollTop = 0))
    await page.waitForTimeout(100)

    // 7. A mouse drag with the pen draws one stroke.
    await page.click('[data-tool="pen"]')
    await drag(page, { pointerType: "mouse", pointerId: 1, from: [0.2, 0.55], to: [0.8, 0.55] })
    const after7 = await waitStrokes(page, 4)
    expect(after7 === 4, `${name}: 7 a mouse drag with the pen draws one stroke`, `count ${after7}`)

    // 7b. Q-A 6.2: after a color tap, a stylus that Safari reports as a touch
    // (contact 0.5 x 0.5 px) draws and never scrolls. A finger still scrolls.
    // Cmd+Z removes the test stroke again, so the counts below stay.
    const scrollTop = () => page.evaluate(() => document.querySelector(".scroller").scrollTop)
    await page.click('.swatch[data-color]:nth-child(2)')
    const after7bTap = await page.evaluate(() => {
      const scroller = document.querySelector(".scroller")
      const captured = [1, 2, 3, 4, 5, 6, 7, 8, 9].some((id) => scroller.hasPointerCapture(id))
      return { focus: document.activeElement?.tagName ?? "none", captured }
    })
    expect(after7bTap.focus !== "BUTTON" && !after7bTap.captured, `${name}: 7b after a color tap no button keeps the focus and no pointer is captured`, `focus ${after7bTap.focus}, captured ${after7bTap.captured}`)
    const top7b = await scrollTop()
    await drag(page, { pointerType: "touch", pointerId: 8, size: 0.5, from: [0.2, 0.6], to: [0.8, 0.5] })
    const after7b = await waitStrokes(page, 5)
    const top7b2 = await scrollTop()
    expect(after7b === 5 && top7b2 === top7b, `${name}: 7c a 0.5 px touch contact after a color tap draws and does not scroll`, `count ${after7b}, scrollTop ${top7b} -> ${top7b2}`)
    await drag(page, { pointerType: "touch", pointerId: 9, size: 50, from: [0.5, 0.6], to: [0.5, 0.45] })
    const after7d = await strokeCount(page)
    const top7d = await scrollTop()
    expect(after7d === 5 && top7d > top7b2 + 50, `${name}: 7d a 50 px touch contact still scrolls and does not draw`, `count ${after7d}, scrollTop ${top7b2} -> ${top7d}`)
    // WHY the wait: the finger scroll of 7d moves on with its inertia for about 1.5 s.
    await page.waitForTimeout(2000)
    await page.evaluate(() => (document.querySelector(".scroller").scrollTop = 0))
    await page.waitForTimeout(100)
    if (name === "chromium") {
      const top7e = await scrollTop()
      await drag(page, { pointerType: "touch", pointerId: 10, size: 50, stylusTouch: true, from: [0.2, 0.65], to: [0.8, 0.65] })
      const after7e = await waitStrokes(page, 6)
      const top7e2 = await scrollTop()
      expect(after7e === 6 && top7e2 === top7e, `${name}: 7e a 50 px touch contact with a Touch of touchType stylus draws and does not scroll`, `count ${after7e}, scrollTop ${top7e} -> ${top7e2}`)
      await page.keyboard.press("Meta+z")
    } else {
      report("SKIP", `${name}: 7e a touch contact with a Touch of touchType stylus`, "desktop WebKit cannot make Touch objects. The unit tests cover the rule")
    }
    await page.keyboard.press("Meta+z")
    const after7f = await waitStrokes(page, 4)
    expect(after7f === 4, `${name}: 7f Cmd+Z removes the test strokes of step 7`, `count ${after7f}`)

    // 8. Two-finger double tap is undo, triple tap is redo. Cmd+Z, Cmd+Shift+Z.
    await twoFingerTaps(page, 2)
    const right8 = await strokeCount(page)
    await page.waitForTimeout(TAP_WAIT_MS)
    const after8a = await waitStrokes(page, 3)
    expect(right8 === 4 && after8a === 3, `${name}: 8a a two-finger double tap undoes after the wait`, `at once ${right8}, after wait ${after8a}`)
    await twoFingerTaps(page, 3)
    const after8b = await waitStrokes(page, 4)
    expect(after8b === 4, `${name}: 8b a two-finger triple tap redoes`, `count ${after8b}`)
    await page.keyboard.press("Meta+z")
    const after8c = await waitStrokes(page, 3)
    await page.keyboard.press("Meta+Shift+z")
    const after8d = await waitStrokes(page, 4)
    expect(after8c === 3 && after8d === 4, `${name}: 8c Cmd+Z undoes and Cmd+Shift+Z redoes`, `${after8c}, ${after8d}`)
    report("SKIP", `${name}: 8d two-finger taps with real Touch objects`, "desktop browsers cannot make real touches. The check uses touch Pointer Events. The stylus try on the iPad covers it")

    // 9. The eraser: whole stroke, then part of a stroke.
    await page.click('[data-tool="eraser"]')
    await drag(page, { pointerType: "pen", pointerId: 6, from: [0.5, 0.22], to: [0.5, 0.28] })
    const after9a = await waitStrokes(page, 3)
    expect(after9a === 3, `${name}: 9a the whole-stroke eraser removes one stroke`, `count ${after9a}`)
    await page.click('[data-action="eraser-mode"]')
    await drag(page, { pointerType: "pen", pointerId: 7, from: [0.5, 0.32], to: [0.5, 0.38] })
    const after9b = await waitStrokes(page, 4)
    const ink9 = await inkInfo(page, [[0.5, 0.35], [0.3, 0.35], [0.7, 0.35]])
    expect(after9b === 4 && ink9.probes[0] === 0 && ink9.probes[1] > 200 && ink9.probes[2] > 200, `${name}: 9b the part eraser splits one stroke into two`, `count ${after9b}, alpha at cut ${ink9.probes[0]}, sides ${ink9.probes[1]} ${ink9.probes[2]}`)
    await page.click('[data-tool="pen"]')

    // 10. Ctrl+wheel zooms. The ink stays on the same spot of the page.
    const before10 = await inkInfo(page)
    const zoom0 = await page.evaluate(() => Number(document.querySelector(".pdf-view").dataset.zoom))
    await page.evaluate(() => {
      const scroller = document.querySelector(".scroller")
      const rect = document.querySelector('.page[data-page="1"]').getBoundingClientRect()
      for (let i = 0; i < 5; i++) scroller.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, ctrlKey: true, deltaY: -10, clientX: rect.left + rect.width * 0.5, clientY: rect.top + rect.height * 0.4 }))
    })
    await page.waitForTimeout(400)
    await page.waitForFunction(() => {
      const pdfCanvas = document.querySelector('.page[data-page="1"] canvas.page-pdf')
      const page = document.querySelector('.page[data-page="1"]')
      return pdfCanvas && pdfCanvas.width > 0 && Math.abs(pdfCanvas.width / devicePixelRatio - page.getBoundingClientRect().width) < 3
    }, null, { timeout: 10_000 }).catch(() => undefined)
    const zoom1 = await page.evaluate(() => Number(document.querySelector(".pdf-view").dataset.zoom))
    const after10 = await inkInfo(page)
    const shift = Math.hypot(after10.cx - before10.cx, after10.cy - before10.cy)
    expect(zoom1 > zoom0 * 1.3 && shift < 0.005 && after10.pixels > before10.pixels * 1.3, `${name}: 10 Ctrl+wheel zooms and the ink stays on its spot`, `zoom ${zoom0} -> ${zoom1}, ink center moved ${(shift * 100).toFixed(2)}% of the page, ink pixels ${before10.pixels} -> ${after10.pixels}`)
    await page.click('[data-action="fit"]')
    await page.waitForTimeout(300)

    // 11. Reload: the groups, the PDF and every stroke stay.
    await page.reload()
    await page.waitForSelector("body[data-ready='1']", { timeout: 20_000 })
    await waitRendered(page)
    const after11 = await waitStrokes(page, 4)
    const ink11 = await inkInfo(page)
    await shot(page, "3-after-reload")
    await page.click('[data-action="back"]')
    await page.waitForSelector(fileRow)
    const groups11 = await page.locator('.row.group[data-name="Work"], .row.group[data-name="2026"]').count()
    expect(after11 === 4 && ink11.pixels > 0 && groups11 === 2 && (await depthOf(page, fileRow)) === "2", `${name}: 11 after a reload the groups, the PDF and the strokes stay`, `strokes ${after11}, groups ${groups11}`)

    // 12. Offline: the service worker serves the app, IndexedDB the PDF and the ink.
    const controlled = await page
      .waitForFunction(() => navigator.serviceWorker?.controller != null, null, { timeout: 15_000 })
      .then(() => true)
      .catch(() => false)
    if (!controlled) {
      const why = await page.evaluate(() => ("serviceWorker" in navigator ? "the service worker did not take control of the page" : "this engine has no navigator.serviceWorker"))
      if (name === "webkit") report("SKIP", `${name}: 12 offline start`, `${why} in Playwright WebKit`)
      else expect(false, `${name}: 12 offline start`, why)
    } else {
      // WHY two ways: Playwright WebKit stops a page load with "internal error"
      // when the context is offline, also with a service worker in control.
      // The second way stops the hub server, as when the iPad leaves the home Wi-Fi.
      let how = "context.setOffline(true)"
      await context.setOffline(true)
      try {
        try {
          await page.goto(`${BASE}/`)
        } catch (error) {
          if (name !== "webkit") throw error
          // The failed load logs its own console error. It comes from this
          // attempt, not from the page.
          offlineAttempt = true
          report("SKIP", `${name}: 12a offline start with context.setOffline(true)`, error instanceof Error ? error.message.split("\n")[0] : String(error))
          await context.setOffline(false)
          await stopServer()
          how = "the hub server stopped"
          await page.goto(`${BASE}/`)
        }
        await page.waitForSelector("body[data-ready='1']", { timeout: 20_000 })
        await page.click(`${fileRow} .row-main`)
        await waitRendered(page)
        const after12 = await waitStrokes(page, 4)
        const ink12 = await inkInfo(page)
        const dark12 = await pdfDark(page, 1)
        await shot(page, "4-offline")
        offlineAttempt = false
        expect(after12 === 4 && ink12.pixels > 0 && dark12 > 1000, `${name}: 12 offline the app starts and the PDF opens with its ink`, `${how}: strokes ${after12}, ink pixels ${ink12.pixels}, dark ${dark12}`)
        await page.click('[data-action="back"]')
        await page.waitForSelector(fileRow)
      } finally {
        await context.setOffline(false)
        if (!server) server = await startServer()
      }
    }

    // 13. Trash, Restore, and the delete of the group 2026.
    await rowMenu(page, fileRow, "Delete")
    await page.waitForSelector(fileRow, { state: "detached" })
    await page.click('[data-action="trash"]')
    await page.waitForSelector('.row.trashed[data-name="sample-4-pages"]')
    await page.click('.row.trashed[data-name="sample-4-pages"] [data-action="restore"]')
    await page.waitForSelector(fileRow)
    const restoredDepth = await depthOf(page, fileRow)
    await rowMenu(page, '.row.group[data-name="2026"]', "Delete")
    await answerAsk(page)
    await page.waitForSelector('.row.group[data-name="2026"]', { state: "detached" })
    const movedDepth = await depthOf(page, fileRow)
    expect(restoredDepth === "2" && movedDepth === "1", `${name}: 13 Trash and Restore work, and a group delete moves the PDF to Work`, `depth after restore ${restoredDepth}, after the group delete ${movedDepth}`)

    expect(problems.length === 0, `${name}: no page error, console error or console warning`, problems.join(" | "))
  } catch (error) {
    report("FAIL", `${name}: the steps could not finish`, error instanceof Error ? error.message.split("\n")[0] : String(error))
  } finally {
    await browser.close()
  }
}

// ---- Main ------------------------------------------------------------------------

let server = null

async function stopServer() {
  if (!server) return
  const { child, exited } = server
  server = null
  child.kill("SIGTERM")
  await Promise.race([exited, new Promise((r) => setTimeout(r, 3000))])
  if (child.exitCode === null) child.kill("SIGKILL")
}
try {
  mkdirSync(LOG_DIR, { recursive: true })
  console.log("--- setup ---")
  run("node", ["--import", "tsx", "packages/hub/src/make-cert.ts", "--ensure"])
  report("PASS", "certificate exists and fits this Mac")
  run("pnpm", ["--filter", "@x-pdf/editor", "build"])
  report("PASS", "editor build")
  run("node", ["packages/editor/make-sample-pdf.mjs", SAMPLE])
  report("PASS", "sample PDF with 4 pages", SAMPLE)

  for (const port of [HTTPS_PORT, HTTP_PORT]) {
    if (!expect(await portIsFree(port), `port ${port} is free`)) throw new Error(`Port ${port} is in use. Stop the other server first.`)
  }
  newDataDir()
  server = await startServer()
  report("PASS", `hub server started on ${HTTPS_PORT} and ${HTTP_PORT}`)

  const setup = await fetch(`http://localhost:${HTTP_PORT}/`)
  const setupText = await setup.text()
  expect(setup.status === 200 && setupText.includes("x-pdf: iPad setup") && setupText.includes("/ca.crt"), "setup page on HTTP", `status ${setup.status}`)
  const index = await httpsGet("/")
  expect(index.status === 200 && index.body.toString().includes("<title>x-pdf</title>") && index.headers["cache-control"] === "no-cache", "HTTPS index is trusted with the mkcert CA and has no-cache", `status ${index.status}, ${index.headers["cache-control"]}`)
  const worker = await httpsGet("/service-worker.js")
  expect(worker.status === 200 && /javascript/.test(worker.headers["content-type"]) && worker.headers["cache-control"] === "no-cache", "service worker at the root with no-cache", `${worker.headers["content-type"]}`)
  const manifest = await httpsGet("/manifest.webmanifest")
  expect(manifest.status === 200 && manifest.headers["content-type"].startsWith("application/manifest+json"), "manifest MIME type", manifest.headers["content-type"])
  const pdfWorker = readdirSync(path.join(DIST_DIR, "assets")).find((name) => name.startsWith("pdf.worker") && name.endsWith(".mjs"))
  const workerFile = await httpsGet(`/assets/${pdfWorker}`)
  expect(workerFile.status === 200 && workerFile.headers["content-type"].startsWith("text/javascript"), "pdf.js worker (.mjs) has a JavaScript type", workerFile.headers["content-type"])
  const wasm = await httpsGet("/pdfjs/wasm/openjpeg.wasm")
  expect(wasm.status === 200 && wasm.headers["content-type"] === "application/wasm", ".wasm has the type application/wasm", wasm.headers["content-type"])
  const traversal = await httpsGet("/%2e%2e/%2e%2e/package.json")
  expect(traversal.status === 403 || traversal.status === 404, "a path with .. is refused", `status ${traversal.status}`)

  await checkBrowser("webkit", webkit, {})
  // WHY a new hub: Chromium must start with an empty library too.
  await stopServer()
  newDataDir()
  server = await startServer()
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
