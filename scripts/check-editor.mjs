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
import { createRequire } from "node:module"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { chromium, webkit } from "playwright"
import { makeTestPdf } from "../packages/editor/make-test-pdf.mjs"
import { checkLasso } from "./check-editor-lasso.mjs"
import { checkPolish2 } from "./check-editor-polish2.mjs"
import { checkText } from "./check-editor-text.mjs"
import { checkPicture } from "./check-editor-picture.mjs"
import { checkRecent } from "./check-editor-recent.mjs"
import { checkPolish3 } from "./check-editor-polish3.mjs"
import { checkPolish4 } from "./check-editor-polish4.mjs"
import { checkSweep } from "./check-editor-sweep.mjs"
import { checkPen, fingerTaps } from "./check-editor-pen.mjs"
import { checkScribble } from "./check-editor-scribble.mjs"
import { checkPolish5 } from "./check-editor-polish5.mjs"
import { checkPolish6 } from "./check-editor-polish6.mjs"
import { checkPenBars } from "./check-editor-pen-bars.mjs"
import { checkTintBlock } from "./check-editor-tint.mjs"
import { checkListOrder } from "./check-editor-list-order.mjs"
import { checkListSearch } from "./check-editor-list-search.mjs"
import { checkFigures } from "./check-editor-figures.mjs"
import { checkVisualIssues } from "./check-editor-visual-issues.mjs"
import { checkShapeResize } from "./check-editor-shape-resize.mjs"
import { offlineContext } from "./check-editor-polish6.mjs"
import { checkDiagrams } from "./check-editor-diagrams.mjs"
import { checkDiagramTools } from "./check-editor-diagram-tools.mjs"
import { checkBuildBadge, checkBuildBadgeDiagram, checkBuildBadgeFake } from "./check-editor-build-badge.mjs"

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
const twoFingerTaps = (page, count) => fingerTaps(page, count, 2)

// A two-finger move made of touch Pointer Events around the middle of the
// scroller. `from` and `to` are the x offsets of the two fingers from the
// middle, at the start and at the end. `dy` moves both fingers up or down.
// `liftFirst` lifts the second finger first and moves the first finger 40 px
// more before it lifts, as a hand often does at the end of a pinch.
const twoFingerMove = (page, { from, to, dy = 0, steps = 20, liftFirst = false }) =>
  page.evaluate(
    async ({ from, to, dy, steps, liftFirst }) => {
      const scroller = document.querySelector(".scroller")
      const rect = scroller.getBoundingClientRect()
      const mx = rect.left + rect.width / 2
      const my = rect.top + rect.height / 2
      const fire = (type, id, x, y) =>
        scroller.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: id, pointerType: "touch", isPrimary: id === 21, clientX: x, clientY: y, width: 50, height: 50, buttons: type === "pointerup" ? 0 : 1 }))
      const wait = () => new Promise((r) => setTimeout(r, 16))
      fire("pointerdown", 21, mx + from[0], my)
      fire("pointerdown", 22, mx + from[1], my)
      for (let i = 1; i <= steps; i++) {
        await wait()
        const y = my + (dy * i) / steps
        fire("pointermove", 21, mx + from[0] + ((to[0] - from[0]) * i) / steps, y)
        fire("pointermove", 22, mx + from[1] + ((to[1] - from[1]) * i) / steps, y)
      }
      const endY = my + dy
      if (liftFirst) {
        fire("pointerup", 22, mx + to[1], endY)
        for (let i = 1; i <= 4; i++) {
          await wait()
          fire("pointermove", 21, mx + to[0], endY - 10 * i)
        }
        await wait()
        fire("pointerup", 21, mx + to[0], endY - 40)
      } else {
        await wait()
        fire("pointerup", 21, mx + to[0], endY)
        fire("pointerup", 22, mx + to[1], endY)
      }
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    },
    { from, to, dy, steps, liftFirst },
  )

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
}
// WHY: the ink of a page sits on two canvases since unit 3.1: the highlights
// (page-hl, multiplied onto the PDF) and the pen strokes (page-ink). This is a
// copy that holds both, with the normal look of the alpha, for the steps that
// read the ink as one picture. It is null when the page has no canvas.
window.inkCanvas = (pageSelector) => {
  const parts = ["canvas.page-hl", "canvas.page-ink"].map((name) => document.querySelector(pageSelector + " " + name)).filter((canvas) => canvas && canvas.width > 0)
  if (parts.length === 0) return null
  const copy = document.createElement("canvas")
  copy.width = parts[0].width
  copy.height = parts[0].height
  const ctx = copy.getContext("2d")
  for (const part of parts) ctx.drawImage(part, 0, 0)
  return copy
}`

// The ink of page 1: the count of ink pixels, the center of the ink as a
// fraction of the page, and the alpha at some page fractions.
const inkInfo = (page, probes = []) =>
  page.evaluate((probes) => {
    const canvas = window.inkCanvas('.page[data-page="1"]')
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

// - The client log (POST /log) fails while step 12 stops the hub. The lines wait
//   in the queue of the page, like the sync changes.
// - A byte fetch of /files/<sha256> fails when it runs while step 12 or the
//   picture step stops the hub. The fetch runs in the background, so the race
//   is random. check-sync.mjs accepts the same browser lines.
// - The page asks for /service-worker.js at start and when it comes to the front (unit 4.12
//   part B, the update check of the build badge). The request fails while step 12 stops the
//   hub. The page ignores the failure. WebKit prints it to the console.
const isExpectedNetworkLog = (text, url) =>
  (/^Failed to load resource: the server responded with a status of 404/.test(text) && /\/files\/[0-9a-f]{64}$/.test(url)) ||
  (/^Failed to load resource: (the network connection was lost|Could not connect to the server)/.test(text) && /\/files\/[0-9a-f]{64}$/.test(url)) ||
  /^WebSocket connection to 'wss:\/\/[^']+\/sync\/[^']+' failed/.test(text) ||
  (/\/log$/.test(url) && /Failed to load resource|Fetch API cannot load|Load failed/.test(text)) ||
  (/\/service-worker\.js\b/.test(`${url} ${text}`) && /Failed to load resource|Fetch API cannot load|Load failed/.test(text))

const waitRendered = (page) => page.waitForSelector('.page[data-page="1"][data-rendered="1"]', { timeout: 20_000 })

// WHY the loop: the list draws its rows again on each update of the library and
// closes an open menu (list/file-list.ts render). A late update then closes the
// menu before the item click (unit 4.8 flake). The menu opens again only when it
// is gone. A menu that is open without the item is a real fault and throws.
async function rowMenu(page, rowSelector, label) {
  const item = `.menu .menu-item:text-is("${label}")`
  for (let attempt = 1; ; attempt++) {
    await page.click(`${rowSelector} .row-menu`)
    try {
      await page.waitForSelector(item, { state: "visible", timeout: 2500 })
      await page.click(item, { timeout: 2500 })
      return
    } catch (error) {
      if (attempt >= 3 || (await isShown(page, ".menu"))) throw error
    }
  }
}

// Answers the name or yes dialog of the page (list/ask-dialog.ts). A null
// value presses the OK button with no typing.
async function answerAsk(page, value = null) {
  await page.waitForSelector(".ask-dialog[open]")
  if (value !== null) await page.fill(".ask-dialog[open] .ask-input", value)
  await page.click('.ask-dialog[open] [data-action="ok"]')
  await page.waitForSelector(".ask-dialog", { state: "detached" })
}

// The thickness of the ink at a page fraction: the count of ink rows in the
// column at fx, in a band of +-0.03 of the page height around fy. The unit is
// canvas pixels, so only ratios between two strokes matter.
const inkThickness = (page, fx, fy) =>
  page.evaluate(
    ([fx, fy]) => {
      const canvas = window.inkCanvas('.page[data-page="1"]')
      if (!canvas || canvas.width === 0) return 0
      const data = window.readPixels(canvas)
      const x = Math.round(fx * canvas.width)
      let rows = 0
      for (let y = Math.round((fy - 0.03) * canvas.height); y <= Math.round((fy + 0.03) * canvas.height); y++) if (data[(y * canvas.width + x) * 4 + 3] > 0) rows += 1
      return rows
    },
    [fx, fy],
  )

// A tap on the size slider at a fraction of its track. It returns the size
// that the slider shows. A touch is a finger of 50 px.
const tapSlider = (page, fraction, pointerType = "mouse") =>
  page.evaluate(
    async ({ fraction, pointerType }) => {
      const slider = document.querySelector(".size-slider")
      const track = slider.querySelector(".size-track").getBoundingClientRect()
      const x = track.left + track.width * fraction
      const y = track.top + track.height / 2
      const side = pointerType === "touch" ? 50 : 1
      for (const type of ["pointerdown", "pointerup"]) {
        slider.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 31, pointerType, isPrimary: true, clientX: x, clientY: y, width: side, height: side, button: 0, buttons: type === "pointerup" ? 0 : 1 }))
        await new Promise((r) => setTimeout(r, 30))
      }
      return Number(slider.dataset.value)
    },
    { fraction, pointerType },
  )

// The pixel height of the first element that a selector finds.
const heightOf = (page, selector) => page.evaluate((s) => document.querySelector(s)?.getBoundingClientRect().height ?? 0, selector)

// True when the element has a box on the screen.
const isShown = (page, selector) => page.evaluate((s) => { const node = document.querySelector(s); return !!node && node.getClientRects().length > 0 }, selector)

// A drag in the file list with touch Pointer Events, like a finger on the
// iPad: press, hold for `holdMs`, move to the target, lift. The events go to
// the element under the point, as in a real browser.
const touchDragRow = (page, fromSelector, toSelector, holdMs = 650) =>
  page.evaluate(
    async ({ fromSelector, toSelector, holdMs }) => {
      const center = (s) => {
        const box = document.querySelector(s).getBoundingClientRect()
        return [box.left + Math.min(box.width / 2, 160), box.top + box.height / 2]
      }
      const fire = (type, [x, y]) =>
        (document.elementFromPoint(x, y) ?? document.body).dispatchEvent(
          new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 41, pointerType: "touch", isPrimary: true, clientX: x, clientY: y, width: 40, height: 40, button: 0, buttons: type === "pointerup" ? 0 : 1 }),
        )
      const from = center(fromSelector)
      fire("pointerdown", from)
      await new Promise((r) => setTimeout(r, holdMs))
      // WHY measure the target after the hold: the "Top level" target shows
      // only when the drag starts.
      const to = center(toSelector)
      for (let i = 1; i <= 12; i++) {
        fire("pointermove", [from[0] + ((to[0] - from[0]) * i) / 12, from[1] + ((to[1] - from[1]) * i) / 12])
        await new Promise((r) => setTimeout(r, 16))
      }
      fire("pointerup", to)
      await new Promise((r) => setTimeout(r, 100))
    },
    { fromSelector, toSelector, holdMs },
  )

// The same drag with the real mouse of the browser, like on the Mac.
async function mouseDragRow(page, fromSelector, toSelector) {
  const from = await page.locator(fromSelector).boundingBox()
  await page.mouse.move(from.x + Math.min(from.width / 2, 160), from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(from.x + Math.min(from.width / 2, 160) + 10, from.y + from.height / 2 + 10, { steps: 3 })
  const to = await page.locator(toSelector).boundingBox()
  await page.mouse.move(to.x + Math.min(to.width / 2, 160), to.y + to.height / 2, { steps: 12 })
  await page.mouse.up()
  await page.waitForTimeout(100)
}

// The name of the group that holds a row of the tree, or "" at the top level.
const parentOf = (page, selector) =>
  page.evaluate((s) => {
    const row = document.querySelector(s)
    if (!row) return null
    const depth = Number(row.style.getPropertyValue("--depth"))
    let node = row.previousElementSibling
    while (node) {
      if (node.classList.contains("group") && Number(node.style.getPropertyValue("--depth")) === depth - 1) return node.dataset.name
      node = node.previousElementSibling
    }
    return depth === 0 ? "" : null
  }, selector)

const fileRow = '.row.file[data-name="sample-4-pages"]'
const depthOf = (page, selector) => page.evaluate((s) => document.querySelector(s)?.style.getPropertyValue("--depth") ?? null, selector)

// ---- Unit 1.5 helpers ------------------------------------------------------------

// The page ids in page order, and in the order of the Pages tab.
const pageIds = (page) => page.$$eval(".content .page", (nodes) => nodes.sort((a, b) => Number(a.dataset.page) - Number(b.dataset.page)).map((n) => n.dataset.pageId))
const thumbIds = (page) => page.$$eval(".pages-tab .thumb-item", (nodes) => nodes.map((n) => n.dataset.pageId))
const pageData = (page, id, key) => page.evaluate(([id, key]) => document.querySelector(`.page[data-page-id="${id}"]`)?.dataset[key] ?? null, [id, key])
const strokesOf = async (page, id) => Number((await pageData(page, id, "strokes")) ?? -1)
const positionLabel = async (page) => ((await page.textContent(".page-number")) ?? "").trim()
const waitPageRendered = (page, id) => page.waitForSelector(`.page[data-page-id="${id}"][data-rendered="1"]`, { timeout: 20_000 })

// The page number box: a tap opens the field, a number and Enter jump.
// `shown` is the number that the box shows after the jump. It differs from
// `number` when the number is larger than the page count.
async function goToNumber(page, number, shown = number) {
  await page.click(".page-number")
  await page.fill(".page-input", String(number))
  await page.press(".page-input", "Enter")
  await page.waitForFunction((n) => document.querySelector(".page-number")?.dataset.number === String(n), shown, { timeout: 3000 })
  await page.waitForTimeout(200)
}

// A synthetic drag on a page of the column, in fractions of the page as shown.
const dragPage = (page, id, { pointerType = "pen", pointerId = 61, from, to, steps = 12 }) =>
  page.evaluate(
    async ({ id, pointerType, pointerId, from, to, steps }) => {
      const scroller = document.querySelector(".scroller")
      const rect = document.querySelector(`.page[data-page-id="${id}"]`).getBoundingClientRect()
      const at = (f) => [rect.left + rect.width * f[0], rect.top + rect.height * f[1]]
      const fire = (type, [x, y]) =>
        scroller.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId, pointerType, isPrimary: true, clientX: x, clientY: y, width: 1, height: 1, button: 0, buttons: type === "pointerup" ? 0 : 1, pressure: type === "pointerup" ? 0 : 0.5 }))
      fire("pointerdown", at(from))
      for (let i = 1; i <= steps; i++) {
        await new Promise((r) => setTimeout(r, 8))
        fire("pointermove", at([from[0] + ((to[0] - from[0]) * i) / steps, from[1] + ((to[1] - from[1]) * i) / steps]))
      }
      fire("pointerup", at(to))
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    },
    { id, pointerType, pointerId, from, to, steps },
  )

// The ink of a page: the count of ink pixels, the ink center as a fraction of
// the page, and the alpha at some page fractions.
const inkOf = (page, id, probes = []) =>
  page.evaluate(
    ({ id, probes }) => {
      const canvas = window.inkCanvas(`.page[data-page-id="${id}"]`)
      if (!canvas || canvas.width === 0) return { pixels: 0, cx: 0, cy: 0, probes: probes.map(() => 0) }
      const data = window.readPixels(canvas)
      let pixels = 0
      let sx = 0
      let sy = 0
      for (let y = 0; y < canvas.height; y++)
        for (let x = 0; x < canvas.width; x++)
          if (data[(y * canvas.width + x) * 4 + 3] > 0) {
            pixels += 1
            sx += x
            sy += y
          }
      const alphaAt = ([fx, fy]) => {
        const cx = Math.round(fx * canvas.width)
        const cy = Math.round(fy * canvas.height)
        let best = 0
        for (let y = cy - 4; y <= cy + 4; y++) for (let x = cx - 4; x <= cx + 4; x++) if (x >= 0 && y >= 0 && x < canvas.width && y < canvas.height) best = Math.max(best, data[(y * canvas.width + x) * 4 + 3])
        return best
      }
      return { pixels, cx: pixels ? sx / pixels / canvas.width : 0, cy: pixels ? sy / pixels / canvas.height : 0, probes: probes.map(alphaAt) }
    },
    { id, probes },
  )

// The count of pixels on the PDF canvas of a page that are not white.
const pdfNonWhite = (page, id) =>
  page.evaluate((id) => {
    const canvas = document.querySelector(`.page[data-page-id="${id}"] canvas.page-pdf`)
    if (!canvas || canvas.width === 0) return -1
    const data = window.readPixels(canvas)
    let count = 0
    for (let i = 0; i < data.length; i += 4) if (data[i + 3] > 0 && (data[i] < 245 || data[i + 1] < 245 || data[i + 2] < 245)) count += 1
    return count
  }, id)

// Opens the side panel on the Pages tab. At 768 px a pick closes the panel.
async function ensureSide(page) {
  const open = await page.evaluate(() => {
    const panel = document.querySelector(".side-panel")
    return !!panel && panel.getClientRects().length > 0
  })
  if (!open) await page.click('[data-action="side-panel"]')
  await page.waitForSelector(".side-panel", { state: "visible" })
  await page.click('.tab-button[data-tab="pages"]')
  await page.waitForSelector(".pages-tab .thumb-item")
}

// The fold of the page menu that holds each entry (unit 1.6: Add page, Rotate).
const MENU_FOLD = { "add-blank": "add-page", "add-lined": "add-page", "add-grid": "add-page", "add-copy": "add-page", join: "add-page", "rotate-left": "rotate", "rotate-right": "rotate" }

// The page menu of a picture in the Pages tab. With `item` it picks an entry.
// An entry in a fold opens the fold first. With `placement` ("before") it
// picks that side of the switch in the Add page fold.
async function thumbMenu(page, id, item = null, placement = null) {
  await ensureSide(page)
  await page.click(`.pages-tab .thumb-item[data-page-id="${id}"] [data-action="page-menu"]`)
  await page.waitForSelector(".menu")
  if (!item) return
  const fold = MENU_FOLD[item]
  if (fold) await page.click(`.menu [data-item="${fold}"]`)
  if (placement) await page.click(`.menu .menu-choice-option[data-value="${placement}"]`)
  await page.click(`.menu [data-item="${item}"]`)
}

// True when the picture of a page in the Pages tab has ink pixels.
const thumbHasInk = (page, id) =>
  page.evaluate((id) => {
    // The ink of a picture sits on two canvases: the highlights and the pen strokes.
    for (const name of ["thumb-hl", "thumb-ink"]) {
      const canvas = document.querySelector(`.pages-tab .thumb-item[data-page-id="${id}"] .thumb-frame canvas.${name}`)
      if (!canvas || canvas.width === 0) continue
      const data = window.readPixels(canvas)
      for (let i = 3; i < data.length; i += 4) if (data[i] > 0) return true
    }
    return false
  }, id)

// Waits until every picture that shows on the screen has its canvas.
const thumbsDrawn = (page) =>
  page.waitForFunction(
    () => {
      const frames = [...document.querySelectorAll(".pages-tab .thumb-frame")].filter((f) => {
        const box = f.getBoundingClientRect()
        return box.bottom > 0 && box.top < innerHeight
      })
      return frames.length > 0 && frames.every((f) => (f.querySelector("canvas")?.width ?? 0) > 0)
    },
    null,
    { timeout: 20_000 },
  )

// The rows of the toolbar: the count of different tops of its visible children.
const toolbarRows = (page) =>
  page.evaluate(() => {
    const kids = [...document.querySelectorAll(".view-bar button, .view-bar .size-slider")].filter((c) => c.getClientRects().length > 0)
    return new Set(kids.map((c) => Math.round(c.getBoundingClientRect().top))).size
  })

// A long press drag of touch Pointer Events between two elements of the Pages
// tab, like a finger on the iPad. `edge` is the fraction of the target height
// where the finger lifts (0.25 is the upper part).
const touchDragThumb = (page, fromSelector, toSelector, { holdMs = 650, edge = 0.25 } = {}) =>
  page.evaluate(
    async ({ fromSelector, toSelector, holdMs, edge }) => {
      const point = (selector, fy) => {
        const box = document.querySelector(selector).getBoundingClientRect()
        return [box.left + box.width / 2, box.top + box.height * fy]
      }
      const fire = (type, [x, y]) =>
        (document.elementFromPoint(x, y) ?? document.body).dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 71, pointerType: "touch", isPrimary: true, clientX: x, clientY: y, width: 40, height: 40, button: 0, buttons: type === "pointerup" ? 0 : 1 }))
      const from = point(fromSelector, 0.5)
      fire("pointerdown", from)
      await new Promise((r) => setTimeout(r, holdMs))
      const to = point(toSelector, edge)
      for (let i = 1; i <= 12; i++) {
        fire("pointermove", [from[0] + ((to[0] - from[0]) * i) / 12, from[1] + ((to[1] - from[1]) * i) / 12])
        await new Promise((r) => setTimeout(r, 16))
      }
      fire("pointerup", to)
      await new Promise((r) => setTimeout(r, 150))
    },
    { fromSelector, toSelector, holdMs, edge },
  )

// The same drag with the real mouse, like on the Mac.
async function mouseDragThumb(page, fromSelector, toSelector, { edge = 0.25 } = {}) {
  const from = await page.locator(fromSelector).boundingBox()
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(from.x + from.width / 2 + 10, from.y + from.height / 2 - 10, { steps: 3 })
  const to = await page.locator(toSelector).boundingBox()
  await page.mouse.move(to.x + to.width / 2, to.y + to.height * edge, { steps: 12 })
  await page.mouse.up()
  await page.waitForTimeout(150)
}

// ---- The steps of unit 1.5 ---------------------------------------------------------

// The page starts at the file list. The steps add two small PDFs to the library.
async function checkUnit15(name, page, shot) {
  // WHY any page: a reload keeps the place in the PDF, so page 1 may stay off the screen.
  const waitAnyRendered = () => page.waitForSelector('.page[data-rendered="1"]', { timeout: 20_000 })
  const wide = name !== "webkit"
  const home = wide ? { width: 1180, height: 820 } : { width: 768, height: 1024 }
  const outlinePdf = makeTestPdf({
    pages: [{ lines: ["Chapter One", "Café and cafe here"] }, { lines: ["Section One Point One", "CAFÉ again"] }, { lines: ["Chapter Two", "crème brûlée"] }],
    outline: [
      { title: "Chapter One", page: 1, children: [{ title: "Section 1.1", page: 2 }] },
      { title: "Chapter Two", page: 3 },
    ],
  })
  const noTextPdf = makeTestPdf({ pages: [{ lines: [] }] })
  await page.setViewportSize(home)
  await page.setInputFiles("input.file-input", { name: "outline-3-pages.pdf", mimeType: "application/pdf", buffer: outlinePdf })
  await page.waitForSelector('.row.file[data-name="outline-3-pages"]')
  await page.setInputFiles("input.file-input", { name: "no-text-1-page.pdf", mimeType: "application/pdf", buffer: noTextPdf })
  await page.waitForSelector('.row.file[data-name="no-text-1-page"]')
  const openFile = async (fileName) => {
    await page.click(`.row.file[data-name="${fileName}"] .row-main`)
    await waitAnyRendered()
  }
  const backToList = async () => {
    await page.click('[data-action="back"]')
    await page.waitForSelector(fileRow)
  }
  const reopen = async () => {
    await page.reload()
    await page.waitForSelector("body[data-ready='1']", { timeout: 20_000 })
    await waitAnyRendered()
  }

  // 21. The side panel. At 768 px it lies over the page and closes after a
  // pick. At 1180 px it sits beside the page and stays open. The state stays
  // after a reload.
  await openFile("sample-4-pages")
  const closed21 = !(await isShown(page, ".side-panel"))
  await page.click('[data-action="side-panel"]')
  await page.waitForSelector(".side-panel", { state: "visible" })
  await page.waitForFunction(() => document.querySelectorAll(".pages-tab .thumb-item").length === 4)
  const layout = (width, height) =>
    page.setViewportSize({ width, height }).then(() => page.waitForTimeout(300)).then(() =>
      page.evaluate(() => {
        const panel = document.querySelector(".side-panel")
        const stage = document.querySelector(".stage")
        const body = document.querySelector(".view-body")
        return { position: getComputedStyle(panel).position, stage: Math.round(stage.getBoundingClientRect().width), body: Math.round(body.getBoundingClientRect().width), panel: Math.round(panel.getBoundingClientRect().width) }
      }),
    )
  const narrow21 = await layout(768, 1024)
  await thumbsDrawn(page)
  await shot(page, "11-pages-tab-768")
  const wide21 = await layout(1180, 820)
  await thumbsDrawn(page)
  await shot(page, "12-pages-tab-1180")
  expect(closed21 && narrow21.position === "absolute" && narrow21.stage === narrow21.body, `${name}: 21a the side panel starts closed and lies over the page at 768 px`, `closed ${closed21}, ${JSON.stringify(narrow21)}`)
  expect(wide21.position !== "absolute" && wide21.stage + wide21.panel <= wide21.body + 1 && wide21.panel > 150, `${name}: 21b the side panel sits beside the page at 1180 px`, JSON.stringify(wide21))
  await page.click('.pages-tab .thumb-item[data-page-id="p3"] .thumb-slot')
  await page.waitForTimeout(300)
  const stays21 = await isShown(page, ".side-panel")
  await page.setViewportSize({ width: 768, height: 1024 })
  await page.waitForTimeout(300)
  await page.click('.pages-tab .thumb-item[data-page-id="p2"] .thumb-slot')
  await page.waitForTimeout(300)
  const closes21 = !(await isShown(page, ".side-panel"))
  expect(stays21 && closes21, `${name}: 21c a pick keeps the panel open at 1180 px and closes it at 768 px`, `1180 px open ${stays21}, 768 px closed ${closes21}`)
  await page.setViewportSize({ width: 1180, height: 820 })
  await page.waitForTimeout(300)
  await page.click('[data-action="side-panel"]')
  await page.waitForSelector(".side-panel", { state: "visible" })
  await reopen()
  const openAfter = await isShown(page, ".side-panel")
  await page.click('[data-action="side-panel"]')
  await reopen()
  const closedAfter = !(await isShown(page, ".side-panel"))
  expect(openAfter && closedAfter, `${name}: 21d the open or closed side panel stays after a reload`, `open after reload ${openAfter}, closed after reload ${closedAfter}`)
  await page.setViewportSize(home)
  await page.waitForTimeout(300)

  // 22. The Pages tab: a tap goes to the page, the current page has a frame, the
  // page number shows "N / M", and a typed number jumps.
  await ensureSide(page)
  await page.waitForFunction(() => document.querySelectorAll(".pages-tab .thumb-item").length === 4)
  await page.click('.pages-tab .thumb-item[data-page-id="p3"] .thumb-slot')
  await page.waitForFunction(() => document.querySelector(".page-number")?.dataset.number === "3", null, { timeout: 3000 })
  const frame22 = await page.$$eval(".pages-tab .thumb-item", (nodes) => nodes.filter((n) => n.dataset.current === "true").map((n) => n.dataset.pageId).join(","))
  const label22 = await positionLabel(page)
  await page.click(".page-number")
  const input22 = await isShown(page, ".page-input")
  await page.fill(".page-input", "2")
  await page.press(".page-input", "Enter")
  await page.waitForFunction(() => document.querySelector(".page-number")?.dataset.number === "2", null, { timeout: 3000 })
  const label22b = await positionLabel(page)
  await goToNumber(page, 99, 4)
  const label22c = await positionLabel(page)
  expect(frame22 === "p3" && label22 === "3 / 4" && input22 && label22b === "2 / 4" && label22c === "4 / 4", `${name}: 22 a tap goes to the page, the current page has a frame, and the page number "N / M" jumps`, `frame ${frame22}, ${label22}, typed 2: ${label22b}, typed 99: ${label22c}`)

  // 23. Add a blank, a lined and a grid page after page 2. Draw on each. Reload.
  await page.click('[data-tool="pen"]')
  await goToNumber(page, 2)
  await thumbMenu(page, "p2")
  await shot(page, "13-page-menu")
  await page.click('.menu [data-item="add-page"]')
  await page.click('.menu [data-item="add-blank"]')
  await page.waitForFunction(() => document.querySelectorAll(".content .page").length === 5)
  let ids = await pageIds(page)
  const blank = ids[2]
  await thumbMenu(page, blank, "add-lined")
  await page.waitForFunction(() => document.querySelectorAll(".content .page").length === 6)
  ids = await pageIds(page)
  const lined = ids[3]
  await thumbMenu(page, lined, "add-grid")
  await page.waitForFunction(() => document.querySelectorAll(".content .page").length === 7)
  ids = await pageIds(page)
  const grid = ids[4]
  const kinds23 = [await pageData(page, blank, "kind"), await pageData(page, lined, "kind"), await pageData(page, grid, "kind")]
  const order23 = ids.join(",")
  expect(ids[0] === "p1" && ids[1] === "p2" && ids[5] === "p3" && ids[6] === "p4" && kinds23.join(",") === "blank,lined,grid", `${name}: 23a a blank, a lined and a grid page come after page 2`, `order ${order23}, kinds ${kinds23}`)
  const white = []
  const ink23 = []
  for (const [position, id] of [[3, blank], [4, lined], [5, grid]]) {
    await goToNumber(page, position)
    await waitPageRendered(page, id)
    await dragPage(page, id, { from: [0.2, 0.4], to: [0.8, 0.4] })
    await page.waitForFunction(([id]) => document.querySelector(`.page[data-page-id="${id}"]`)?.dataset.strokes === "1", [id], { timeout: 3000 })
    white.push(await pdfNonWhite(page, id))
    ink23.push((await inkOf(page, id, [[0.5, 0.4]])).probes[0])
    if (id === lined) await shot(page, "14-lined-page-with-ink")
    if (id === grid) await shot(page, "15-grid-page-with-ink")
  }
  expect(white[0] === 0 && white[1] > 500 && white[2] > 500 && ink23.every((alpha) => alpha > 200), `${name}: 23b each template page shows its lines and takes ink`, `non-white pixels blank ${white[0]}, lined ${white[1]}, grid ${white[2]}, ink alpha ${ink23}`)
  await page.waitForTimeout(500)
  await reopen()
  const after23 = await pageIds(page)
  const strokes23 = [await strokesOf(page, blank), await strokesOf(page, lined), await strokesOf(page, grid)]
  expect(after23.join(",") === order23 && strokes23.join(",") === "1,1,1" && (await pageData(page, lined, "kind")) === "lined", `${name}: 23c after a reload the pages, their order and their ink stay`, `order ${after23.join(",")}, strokes ${strokes23}`)
  await ensureSide(page)
  await page.evaluate(() => (document.querySelector(".pages-tab").scrollTop = 0))
  const thumbInk = await page
    .waitForFunction(() => document.querySelector('.pages-tab .thumb-item:nth-child(3) .thumb-frame canvas.thumb-ink')?.width > 0, null, { timeout: 5000 })
    .then(() => thumbHasInk(page, blank))
  await page.waitForTimeout(1500)
  expect(thumbInk || (await thumbHasInk(page, blank)), `${name}: 23d the picture of a page in the Pages tab shows its ink`, `blank page picture has ink ${await thumbHasInk(page, blank)}`)

  // 24. Reorder by drag. WebKit: a long press and touch (the iPad). Chromium: the mouse (the Mac).
  const first = (id) => `.pages-tab .thumb-item[data-page-id="${id}"]`
  await ensureSide(page)
  await page.evaluate(() => (document.querySelector(".pages-tab").scrollTop = 0))
  await thumbsDrawn(page)
  const before24 = await thumbIds(page)
  if (name === "webkit") {
    // A finger that moves at once scrolls the tab and moves nothing.
    await touchDragThumb(page, first(blank), first("p1"), { holdMs: 0 })
    const swipe = await thumbIds(page)
    expect(swipe.join(",") === before24.join(",") && (await page.locator(".thumb-item.dragging, .thumb-item.armed").count()) === 0, `${name}: 24a a finger swipe with no long press moves nothing`, `order ${swipe.join(",")}`)
    await touchDragThumb(page, first(blank), first("p1"))
  } else {
    await mouseDragThumb(page, first(blank), first("p1"))
  }
  await page.waitForFunction((id) => document.querySelector(".pages-tab .thumb-item")?.dataset.pageId === id, blank, { timeout: 3000 }).catch(() => undefined)
  const moved = await thumbIds(page)
  const columnMoved = await pageIds(page)
  const want24 = [blank, "p1", "p2", lined, grid, "p3", "p4"]
  expect(moved.join(",") === want24.join(",") && columnMoved.join(",") === want24.join(",") && (await strokesOf(page, blank)) === 1, `${name}: 24b a drag (${name === "webkit" ? "long press and touch" : "mouse"}) moves a page before another, with its ink`, `Pages tab ${moved.join(",")}, page column ${columnMoved.join(",")}`)
  await reopen()
  expect((await pageIds(page)).join(",") === want24.join(","), `${name}: 24c the new order stays after a reload`, (await pageIds(page)).join(","))

  // 25. Rotate right turns the page and its ink. A stroke on the rotated page lands under the pointer.
  await goToNumber(page, 2)
  await waitPageRendered(page, "p1")
  const ratioOf = (id) => page.evaluate((id) => { const b = document.querySelector(`.page[data-page-id="${id}"]`).getBoundingClientRect(); return b.width / b.height }, id)
  const ratio0 = await ratioOf("p1")
  const ink0 = await inkOf(page, "p1")
  await thumbMenu(page, "p1", "rotate-right")
  await page.waitForFunction(() => document.querySelector('.page[data-page-id="p1"]')?.dataset.rotation === "90" && document.querySelector('.page[data-page-id="p1"]')?.dataset.rendered === "1", null, { timeout: 10_000 })
  const ratio1 = await ratioOf("p1")
  const ink1 = await inkOf(page, "p1")
  const content1 = await pdfNonWhite(page, "p1")
  // A turn of 90 degrees to the right moves the point (x, y) to (1 - y, x).
  expect(Math.abs(ratio0 - 0.707) < 0.02 && Math.abs(ratio1 - 1.414) < 0.03 && Math.abs(ink1.cx - (1 - ink0.cy)) < 0.02 && Math.abs(ink1.cy - ink0.cx) < 0.02 && content1 > 2000, `${name}: 25a Rotate right turns the page, its ink and its content together`, `ratio ${ratio0.toFixed(3)} -> ${ratio1.toFixed(3)}, ink center (${ink0.cx.toFixed(3)}, ${ink0.cy.toFixed(3)}) -> (${ink1.cx.toFixed(3)}, ${ink1.cy.toFixed(3)}), content pixels ${content1}`)
  await goToNumber(page, 2)
  const strokes25 = await strokesOf(page, "p1")
  await dragPage(page, "p1", { from: [0.9, 0.1], to: [0.9, 0.3] })
  await page.waitForFunction((want) => document.querySelector('.page[data-page-id="p1"]')?.dataset.strokes === String(want), strokes25 + 1, { timeout: 3000 })
  const probe = await inkOf(page, "p1", [[0.9, 0.2], [0.5, 0.9]])
  await shot(page, "16-rotated-page-with-ink")
  await thumbMenu(page, "p1", "rotate-left")
  await page.waitForFunction(() => document.querySelector('.page[data-page-id="p1"]')?.dataset.rotation === "0" && document.querySelector('.page[data-page-id="p1"]')?.dataset.rendered === "1", null, { timeout: 10_000 })
  const back = await inkOf(page, "p1", [[0.2, 0.1]])
  expect(probe.probes[0] > 200 && probe.probes[1] === 0 && back.probes[0] > 200 && back.pixels > ink0.pixels + 200, `${name}: 25b a stroke on the rotated page lands under the pointer, and Rotate left turns it back`, `alpha under the pointer ${probe.probes[0]}, blank ${probe.probes[1]}, after Rotate left: new stroke ${back.probes[0]}, ink pixels ${ink0.pixels} -> ${back.pixels}`)

  // 26. Delete a page with ink. Undo brings it back with the ink.
  await thumbMenu(page, grid, "delete")
  await page.waitForSelector(".ask-dialog[open]")
  const question = ((await page.textContent(".ask-dialog[open] .ask-text")) ?? "").trim()
  await answerAsk(page)
  await page.waitForFunction((id) => !document.querySelector(`.page[data-page-id="${id}"]`), grid, { timeout: 3000 })
  const left = await pageIds(page)
  const label26 = await positionLabel(page)
  await page.click('[data-action="undo"]')
  await page.waitForFunction((id) => !!document.querySelector(`.page[data-page-id="${id}"]`), grid, { timeout: 3000 })
  const restored = await pageIds(page)
  const strokes26 = await strokesOf(page, grid)
  expect(question === "Delete page 5?" && left.length === 6 && !left.includes(grid) && label26.endsWith("/ 6") && restored.join(",") === want24.join(",") && strokes26 === 1, `${name}: 26 Delete asks first, hides the page with its ink, and Undo brings it back`, `question "${question}", pages ${left.length}, label ${label26}, after Undo ${restored.length} pages, strokes ${strokes26}`)

  // 27. Join: add the pages of another PDF after page 3. They show the right content.
  await thumbMenu(page, "p3", "join")
  await page.waitForSelector(".join-dialog[open]")
  const offered = await page.$$eval(".join-dialog .join-item", (nodes) => nodes.map((n) => n.dataset.id ?? "").length)
  await page.fill(".join-search", "OUTLÍNE")
  const filtered = await page.$$eval(".join-dialog .join-item", (nodes) => nodes.map((n) => n.textContent ?? ""))
  await page.click(".join-dialog .join-item")
  await page.waitForFunction(() => document.querySelectorAll(".content .page").length === 10, null, { timeout: 5000 })
  const ids27 = await pageIds(page)
  const joined = ids27.slice(6, 9)
  const kinds27 = await Promise.all(joined.map((id) => pageData(page, id, "kind")))
  await goToNumber(page, 7)
  await waitPageRendered(page, joined[0])
  const ratio27 = await page.evaluate((id) => { const b = document.querySelector(`.page[data-page-id="${id}"]`).getBoundingClientRect(); return b.width / b.height }, joined[0])
  const content27 = await pdfNonWhite(page, joined[0])
  const note27 = await page.evaluate((id) => document.querySelector(`.page[data-page-id="${id}"] .page-note`)?.hidden ?? true, joined[0])
  expect(offered >= 2 && filtered.length === 1 && filtered[0].includes("outline-3-pages") && ids27[9] === "p4" && kinds27.every((k) => k === "joined") && Math.abs(ratio27 - 0.773) < 0.01 && content27 > 500 && note27, `${name}: 27a the pages of another PDF join after page 3 with the right content`, `offered ${offered}, filter shows ${filtered.length}, kinds ${kinds27}, Letter ratio ${ratio27.toFixed(3)}, content pixels ${content27}`)
  await reopen()
  await goToNumber(page, 8)
  await waitPageRendered(page, joined[1])
  expect((await pageIds(page)).slice(6, 9).join(",") === joined.join(",") && (await pdfNonWhite(page, joined[1])) > 500, `${name}: 27b the joined pages stay and render after a reload`, `${(await pageIds(page)).length} pages`)

  // 28. Contents: a PDF with an outline lists its entries, nested entries fold, a tap goes to the page.
  await ensureSide(page)
  await page.click('.tab-button[data-tab="contents"]')
  await page.waitForFunction(() => {
    const tab = document.querySelector(".contents-tab")
    return !!tab && (tab.querySelector(".contents-list") !== null || (tab.textContent ?? "").trim().length > 0) && !(tab.textContent ?? "").includes("Reading")
  }, null, { timeout: 10_000 })
  const none28 = ((await page.textContent(".contents-tab")) ?? "").trim()
  await backToList()
  await openFile("outline-3-pages")
  await ensureSide(page)
  await page.click('.tab-button[data-tab="contents"]')
  await page.waitForSelector(".contents-tab .contents-row")
  const rows = () => page.$$eval(".contents-tab .contents-row", (nodes) => nodes.map((n) => (n.querySelector(".contents-title")?.textContent ?? "").trim()))
  const closed28 = await rows()
  await page.click('.contents-tab .contents-fold')
  const open28 = await rows()
  await shot(page, "17-contents-tab")
  await page.click('.contents-tab .contents-title:text-is("Section 1.1")')
  await page.waitForFunction(() => document.querySelector(".page-number")?.dataset.number === "2", null, { timeout: 3000 })
  await ensureSide(page)
  await page.click('.tab-button[data-tab="contents"]')
  await page.click('.contents-tab .contents-fold')
  const folded28 = await rows()
  expect(none28 === "This PDF has no table of contents." && closed28.join("|") === "Chapter One|Chapter Two" && open28.join("|") === "Chapter One|Section 1.1|Chapter Two" && folded28.length === 2, `${name}: 28a Contents lists the entries, folds nested ones, goes to the page, and shows a message for a PDF with none`, `no outline: "${none28}", closed ${closed28.join("|")}, open ${open28.join("|")}, page after the tap ${await positionLabel(page)}`)
  const ids28 = await pageIds(page)
  await thumbMenu(page, ids28[2], "delete")
  await answerAsk(page)
  await page.waitForFunction(() => document.querySelectorAll(".content .page").length === 2, null, { timeout: 3000 })
  await page.click('.tab-button[data-tab="contents"]')
  const deleted28 = await page.evaluate(() => {
    const row = [...document.querySelectorAll(".contents-tab .contents-row")].find((r) => r.querySelector(".contents-title")?.textContent?.trim() === "Chapter Two")
    return { grey: row?.classList.contains("deleted") ?? false, disabled: row?.querySelector(".contents-title")?.disabled ?? false }
  })
  await page.click('[data-action="undo"]')
  await page.waitForFunction(() => document.querySelectorAll(".content .page").length === 3, null, { timeout: 3000 })
  await ensureSide(page)
  await page.click('.tab-button[data-tab="contents"]')
  const alive28 = await page.evaluate(() => {
    const row = [...document.querySelectorAll(".contents-tab .contents-row")].find((r) => r.querySelector(".contents-title")?.textContent?.trim() === "Chapter Two")
    return { grey: row?.classList.contains("deleted") ?? true, disabled: row?.querySelector(".contents-title")?.disabled ?? true }
  })
  expect(deleted28.grey && deleted28.disabled && !alive28.grey && !alive28.disabled, `${name}: 28b an entry of a deleted page is grey and does nothing, and Undo makes it work again`, `deleted ${JSON.stringify(deleted28)}, after Undo ${JSON.stringify(alive28)}`)
  await backToList()

  // 29. Bookmarks: mark two pages, the tab lists them, a tap goes there, unmark removes one.
  await openFile("sample-4-pages")
  const ids29 = await pageIds(page)
  const bookmark = () => page.click('[data-action="bookmark"]')
  const pressed = () => page.getAttribute('[data-action="bookmark"]', "aria-pressed")
  await goToNumber(page, 2)
  await bookmark()
  await goToNumber(page, 5)
  await bookmark()
  const state29 = await pressed()
  await ensureSide(page)
  await page.click('.tab-button[data-tab="bookmarks"]')
  await page.waitForSelector(".bookmarks-tab .bookmark-item")
  const listed = await page.$$eval(".bookmarks-tab .bookmark-item", (nodes) => nodes.map((n) => n.dataset.pageId))
  await page.evaluate(() => (document.querySelector(".bookmarks-tab").scrollTop = 0))
  await thumbsDrawn(page).catch(() => undefined)
  await shot(page, "18-bookmarks-tab")
  await page.click(`.bookmarks-tab .bookmark-item[data-page-id="${ids29[1]}"]`)
  await page.waitForFunction(() => document.querySelector(".page-number")?.dataset.number === "2", null, { timeout: 3000 })
  const unpressed = await pressed()
  await bookmark()
  const after29 = await pressed()
  await ensureSide(page)
  await page.click('.tab-button[data-tab="bookmarks"]')
  const left29 = await page.$$eval(".bookmarks-tab .bookmark-item", (nodes) => nodes.map((n) => n.dataset.pageId))
  expect(state29 === "true" && listed.join(",") === [ids29[1], ids29[4]].join(",") && unpressed === "true" && after29 === "false" && left29.join(",") === ids29[4], `${name}: 29 two bookmarks list in the tab, a tap goes there, and the ribbon unmarks one`, `listed ${listed.length}, after the tap the ribbon is ${unpressed}, after unmark ${after29}, left ${left29.length}`)
  await reopen()
  await ensureSide(page)
  await page.click('.tab-button[data-tab="bookmarks"]')
  await page.waitForSelector(".bookmarks-tab .bookmark-item")
  expect((await page.locator(".bookmarks-tab .bookmark-item").count()) === 1, `${name}: 29b the bookmarks stay after a reload`, `${await page.locator(".bookmarks-tab .bookmark-item").count()} bookmark`)

  // 30. Search in a PDF: the tool panel at the right, the count, next and previous, marks.
  const openTool = async () => {
    if (!(await isShown(page, ".tool-panel"))) await page.click('[data-action="tool-panel"]')
    await page.waitForSelector(".tool-panel", { state: "visible" })
  }
  const waitCount = (text) => page.waitForFunction((text) => document.querySelector(".search-count")?.textContent?.trim() === text, text, { timeout: 8000 }).then(() => true).catch(() => false)
  const waitTotal = (total) => page.waitForFunction((total) => document.querySelector(".search-count")?.dataset.total === String(total), total, { timeout: 8000 }).then(() => true).catch(() => false)
  const countNow = async () => ((await page.textContent(".search-count")) ?? "").trim()
  await openTool()
  const focus30 = await page.evaluate(() => document.activeElement?.className ?? "")
  await page.fill(".search-field", "page")
  const found30 = await waitCount("1 of 8")
  await page.click('[data-action="search-next"]')
  const next30 = await waitCount("2 of 8")
  await page.click('[data-action="search-previous"]')
  await page.click('[data-action="search-previous"]')
  const wrap30 = await waitCount("8 of 8")
  expect(focus30.includes("search-field") && found30 && next30 && wrap30, `${name}: 30a the search button opens the tool panel with the cursor in the field, and the count, next and previous work`, `focus "${focus30}", "page": ${await countNow()}`)
  await page.fill(".search-field", "cafe")
  const cafe = await waitCount("1 of 3")
  await page.waitForFunction(() => document.querySelectorAll(".page[data-kind='joined'] .mark").length === 3, null, { timeout: 5000 }).catch(() => undefined)
  const marks30 = await page.evaluate(() => {
    const colors = (selector) => [...document.querySelectorAll(selector)].map((n) => getComputedStyle(n).backgroundColor)
    return { joined: document.querySelectorAll(".page[data-kind='joined'] .mark").length, other: document.querySelectorAll(".page:not([data-kind='joined']) .mark").length, current: document.querySelectorAll(".mark.current").length, plain: colors(".mark:not(.current)")[0] ?? "", strong: colors(".mark.current")[0] ?? "" }
  })
  expect(cafe && marks30.joined === 3 && marks30.other === 0 && marks30.current === 1 && marks30.plain !== marks30.strong && marks30.plain.startsWith("rgba(255, 214, 0"), `${name}: 30b every match on a joined page has a yellow mark and the current match has a stronger one`, `count ${await countNow()}, marks ${JSON.stringify(marks30)}`)
  await page.click('[data-action="search-next"]')
  const second = await waitCount("2 of 3")
  await page.click('[data-action="search-previous"]')
  await page.click('[data-action="search-previous"]')
  const third = await waitCount("3 of 3")
  const place30 = await positionLabel(page)
  await page.fill(".search-field", "CAFÉ")
  const folded30 = await waitCount("1 of 3")
  await page.fill(".search-field", "creme")
  const accent30 = await waitCount("1 of 1")
  await page.fill(".search-field", "sample")
  const own30 = await waitCount("1 of 4")
  expect(second && third && Number(place30.split(" ")[0]) >= 7 && folded30 && accent30 && own30, `${name}: 30c next and previous scroll to the match, case and accents do not count, and a joined page is searched`, `3 of 3 at page ${place30}, "CAFÉ" ${folded30}, "creme" ${accent30}, "sample" (own pages only, not the 3 template pages) ${own30}`)
  await page.fill(".search-field", "cafe")
  await waitCount("1 of 3")
  await thumbMenu(page, joined[0], "delete")
  await answerAsk(page)
  await openTool()
  const skipped30 = await waitTotal(1)
  await page.click('[data-action="undo"]')
  const back30 = await waitTotal(3)
  expect(skipped30 && back30, `${name}: 30d a deleted page is not searched, and Undo brings its matches back`, `after Delete ${skipped30}, after Undo ${back30}`)
  // WHY a new search: the cursor goes to the first match, so the marks show in the shot.
  await page.fill(".search-field", "")
  await page.fill(".search-field", "cafe")
  await waitCount("1 of 3")
  await openTool()
  await page.waitForSelector(".page[data-kind='joined'][data-rendered='1']", { timeout: 10_000 })
  await shot(page, name === "webkit" ? "19-search-768" : "20-search-1180")
  const other = name === "webkit" ? { width: 1180, height: 820 } : { width: 768, height: 1024 }
  await page.setViewportSize(other)
  await page.waitForTimeout(800)
  await page.waitForSelector(".page[data-kind='joined'][data-rendered='1']", { timeout: 10_000 })
  await shot(page, name === "webkit" ? "20-search-1180" : "19-search-768")
  await page.setViewportSize(home)
  await page.waitForTimeout(300)
  await page.focus(".search-field")
  await page.keyboard.press("Escape")
  await page.waitForTimeout(300)
  const closed30 = !(await isShown(page, ".tool-panel")) && (await page.locator(".mark").count()) === 0
  await page.keyboard.press("Meta+f")
  await page.waitForTimeout(300)
  const keyboard30 = (await isShown(page, ".tool-panel")) && (await page.evaluate(() => document.activeElement?.className ?? "")).includes("search-field")
  expect(closed30 && keyboard30, `${name}: 30e Esc closes the tool panel and takes the marks away, and Cmd+F opens it with the cursor in the field`, `closed ${closed30}, Cmd+F opens ${keyboard30}`)
  await page.keyboard.press("Escape")
  await backToList()
  await openFile("no-text-1-page")
  await openTool()
  await page.fill(".search-field", "a")
  const message30 = await page
    .waitForFunction(() => document.querySelector(".search-note")?.textContent === "This PDF has no searchable text.", null, { timeout: 8000 })
    .then(() => true)
    .catch(() => false)
  expect(message30, `${name}: 30f a PDF with no text shows "This PDF has no searchable text."`, `note "${await page.textContent(".search-note")}"`)
  await page.keyboard.press("Escape")
  await backToList()

  // 31. Lock: the page tools hide or do nothing. Navigation, Contents, Bookmarks and Search still work.
  await openFile("sample-4-pages")
  await page.click('[data-action="lock"]')
  await ensureSide(page)
  await page.evaluate(() => (document.querySelector(".pages-tab").scrollTop = 0))
  const idsLock = await thumbIds(page)
  const addShown = await isShown(page, ".thumb-add")
  await thumbMenu(page, idsLock[1])
  const items31 = await page.$$eval(".menu .menu-item", (nodes) => nodes.map((n) => n.dataset.item))
  await page.keyboard.press("Escape")
  await page.waitForSelector(".menu", { state: "detached" }).catch(() => undefined)
  if (name === "webkit") await touchDragThumb(page, `.pages-tab .thumb-item[data-page-id="${idsLock[2]}"]`, `.pages-tab .thumb-item[data-page-id="${idsLock[0]}"]`)
  else await mouseDragThumb(page, `.pages-tab .thumb-item[data-page-id="${idsLock[2]}"]`, `.pages-tab .thumb-item[data-page-id="${idsLock[0]}"]`)
  const afterDrag = await thumbIds(page)
  const menuAfter = await page.locator(".menu").count()
  expect(!addShown && items31.join(",") === "bookmark" && afterDrag.join(",") === idsLock.join(",") && menuAfter === 0, `${name}: 31a with Lock the add button hides, the page menu has only Bookmark, and a drag moves nothing and opens no menu`, `add button shown ${addShown}, menu ${items31}, order kept ${afterDrag.join(",") === idsLock.join(",")}, menu after the drag ${menuAfter}`)
  await page.click(`.pages-tab .thumb-item[data-page-id="${idsLock[3]}"] .thumb-slot`)
  await page.waitForFunction(() => document.querySelector(".page-number")?.dataset.number === "4", null, { timeout: 3000 })
  await page.click('[data-action="bookmark"]')
  const marked31 = (await page.getAttribute('[data-action="bookmark"]', "aria-pressed")) === "true"
  await ensureSide(page)
  await page.click('.tab-button[data-tab="bookmarks"]')
  const listed31 = await page.locator(".bookmarks-tab .bookmark-item").count()
  await page.click('[data-action="bookmark"]')
  await openTool()
  await page.fill(".search-field", "sample")
  const search31 = await waitCount("1 of 4")
  await page.keyboard.press("Escape")
  await backToList()
  await openFile("outline-3-pages")
  await ensureSide(page)
  await page.click('.tab-button[data-tab="contents"]')
  await page.waitForSelector(".contents-tab .contents-row")
  await page.click('.contents-tab .contents-title:text-is("Chapter Two")')
  await page.waitForFunction(() => document.querySelector(".page-number")?.dataset.number === "3", null, { timeout: 3000 })
  expect(marked31 && listed31 === 2 && search31, `${name}: 31b with Lock a tap on a page, the bookmark button, the Bookmarks tab and Search still work`, `bookmark on ${marked31}, listed ${listed31}, search ${search31}`)
  expect((await positionLabel(page)) === "3 / 3", `${name}: 31c with Lock Contents still goes to the page`, await positionLabel(page))
  await page.click('[data-action="lock"]')
  await backToList()

  // 32. The toolbar at 768 px and the UI scale of 100% has at most 2 rows. Its buttons stay 44 px (a pin is 28 px wide).
  await openFile("sample-4-pages")
  await page.setViewportSize({ width: 768, height: 1024 })
  await page.waitForTimeout(300)
  const rows32 = await toolbarRows(page)
  await page.click('[data-tool="eraser"]')
  const rowsEraser = await toolbarRows(page)
  await page.click('[data-tool="pen"]')
  // WHY a pin may be 28 px wide: its dots sit 28 px apart and the boxes must not overlap (unit 4.2, Q-A 19.2 line 8).
  const small32 = await page.evaluate(() => [...document.querySelectorAll(".view-bar button")].filter((b) => b.getClientRects().length > 0).map((b) => ({ name: b.dataset.action ?? b.dataset.tool ?? b.className, w: Math.round(b.getBoundingClientRect().width), h: Math.round(b.getBoundingClientRect().height), pin: b.classList.contains("pin") })).filter((b) => b.h < 44 || b.w < (b.pin ? 28 : 44)))
  await shot(page, "21-toolbar-768")
  expect(rows32 <= 2 && rowsEraser <= 2 && small32.length === 0, `${name}: 32 the toolbar has at most 2 rows at 768 px, also with the eraser, and every button is at least 44 px`, `rows ${rows32}, with the eraser ${rowsEraser}, small buttons ${JSON.stringify(small32)}`)
  await page.setViewportSize(home)
  await page.waitForTimeout(300)

  // 33. The bytes of every PDF stay the same after all page actions.
  const stored = await storedPdfs(page)
  const sha = (bytes) => createHash("sha256").update(bytes).digest("hex")
  const wanted = [sha(readFileSync(SAMPLE)), sha(outlinePdf), sha(noTextPdf)]
  expect(stored.every((entry) => entry.key === entry.sha) && wanted.every((hash) => stored.some((entry) => entry.key === hash)), `${name}: 33 the stored PDF bytes keep their SHA-256 after all page actions`, `${stored.length} stored PDFs, each key equals the SHA-256 of its bytes, the 3 test PDFs match the files made by the check`)
  await backToList()
}

// The key and the real SHA-256 of every PDF in the storage of the page.
const storedPdfs = (page) =>
  page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open("x-pdf-files")
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    const store = db.transaction("pdfs", "readonly").objectStore("pdfs")
    const ask = (request) => new Promise((resolve) => (request.onsuccess = () => resolve(request.result)))
    // WHY: a transaction ends when the code waits for something else than a request.
    const keys = await ask(store.getAllKeys())
    const values = await Promise.all(keys.map((key) => ask(store.get(key))))
    const result = []
    for (const [index, value] of values.entries()) {
      const bytes = value instanceof Uint8Array ? value : new Uint8Array(value)
      const digest = await crypto.subtle.digest("SHA-256", bytes)
      result.push({ key: keys[index], sha: Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("") })
    }
    return result
  })

// ---- The steps of unit 2.1 ---------------------------------------------------------

// pdf-lib reads the exported files back.
const { PDFArray, PDFDocument, decodePDFRawStream } = createRequire(path.join(ROOT, "packages", "editor", "package.json"))("@cantoo/pdf-lib")

// The content streams of a page of an exported file, as text.
function contentOf(pdfPage) {
  const contents = pdfPage.node.Contents()
  const streams = contents instanceof PDFArray ? contents.asArray().map((_, index) => contents.lookup(index)) : contents ? [contents] : []
  return streams.map((stream) => Buffer.from(decodePDFRawStream(stream).decode()).toString("latin1")).join("\n")
}

// The pages of an exported file: size, turn and content.
async function readExport(bytes) {
  const doc = await PDFDocument.load(bytes)
  return doc.getPages().map((pdfPage) => ({
    width: Math.round(pdfPage.getWidth() * 100) / 100,
    height: Math.round(pdfPage.getHeight() * 100) / 100,
    rotation: pdfPage.getRotation().angle,
    content: contentOf(pdfPage),
  }))
}

// Runs `act`, which makes the page offer a file, and saves the file.
async function saveDownload(page, act, file) {
  const [download] = await Promise.all([page.waitForEvent("download", { timeout: 30_000 }), act()])
  await download.saveAs(file)
  return { fileName: download.suggestedFilename(), bytes: readFileSync(file) }
}

// The darkest pixel (red + green + blue, white is 765) in a box of 9 x 9
// pixels at a page fraction of the PDF canvas of a page.
const pdfPixel = (page, id, [fx, fy]) =>
  page.evaluate(
    ({ id, fx, fy }) => {
      const canvas = document.querySelector(`.page[data-page-id="${id}"] canvas.page-pdf`)
      if (!canvas || canvas.width === 0) return 765
      const data = window.readPixels(canvas)
      const cx = Math.round(fx * canvas.width)
      const cy = Math.round(fy * canvas.height)
      let best = 765
      for (let y = cy - 4; y <= cy + 4; y++) for (let x = cx - 4; x <= cx + 4; x++) if (x >= 0 && y >= 0 && x < canvas.width && y < canvas.height) best = Math.min(best, data[(y * canvas.width + x) * 4] + data[(y * canvas.width + x) * 4 + 1] + data[(y * canvas.width + x) * 4 + 2])
      return best
    },
    { id, fx, fy },
  )

async function checkUnit21(name, page, shot, context) {
  const wide = name !== "webkit"
  const home = wide ? { width: 1180, height: 820 } : { width: 768, height: 1024 }
  const row = (fileName) => `.row.file[data-name="${fileName}"]`
  const waitAnyRendered = () => page.waitForSelector('.page[data-rendered="1"]', { timeout: 20_000 })
  const openFile = async (fileName) => {
    await page.click(`${row(fileName)} .row-main`)
    await waitAnyRendered()
  }
  const backToList = async () => {
    await page.click('[data-action="back"]')
    await page.waitForSelector(".list-bar", { state: "visible" })
  }
  const openTool = async () => {
    if (!(await isShown(page, ".tool-panel"))) await page.click('[data-action="tool-panel"]')
    await page.waitForSelector(".tool-panel", { state: "visible" })
  }
  const closePanels = async () => {
    if (await isShown(page, ".tool-panel")) await page.click('[data-action="tool-panel"]')
    if (await isShown(page, ".side-panel")) await page.click('[data-action="side-panel"]')
    await page.waitForTimeout(300)
  }
  const exportFromPanel = async (label) => {
    await openTool()
    const file = path.join(LOG_DIR, `editor-${name}-${label}.pdf`)
    const saved = await saveDownload(page, () => page.click('[data-action="export"]'), file)
    await page.waitForSelector('.export-note[data-state="ok"]', { timeout: 10_000 })
    return { ...saved, file }
  }
  const sha = (bytes) => createHash("sha256").update(bytes).digest("hex")

  // WHY a stub: a desktop browser has no share sheet. Export then downloads the file.
  await context.addInitScript(() => Object.defineProperty(navigator, "canShare", { value: () => false, configurable: true }))
  await page.reload()
  await page.waitForSelector("body[data-ready='1']", { timeout: 20_000 })
  await page.setViewportSize(home)
  const source = makeTestPdf({
    pages: [{ lines: ["Export page one", "Alpha text"] }, { lines: ["Export page two", "Beta text"] }, { lines: ["Export page three", "Gamma text"] }],
    outline: [{ title: "One", page: 1 }, { title: "Two", page: 2 }, { title: "Three", page: 3 }],
  })
  await page.setInputFiles("input.file-input", { name: "export-3-pages.pdf", mimeType: "application/pdf", buffer: source })
  await page.waitForSelector(row("export-3-pages"))

  // 34. Export from the tool panel: a pen stroke and a highlighter stroke on
  // page 1, a lined page after page 1, page 2 turned right, page 3 deleted.
  await openFile("export-3-pages")
  await closePanels()
  const before34 = [await pdfPixel(page, "p1", [0.5, 0.3]), await pdfPixel(page, "p1", [0.5, 0.4])]
  await page.click('[data-tool="pen"]')
  await drag(page, { pointerType: "pen", pointerId: 31, from: [0.2, 0.3], to: [0.8, 0.3] })
  await page.click('[data-tool="highlighter"]')
  await drag(page, { pointerType: "pen", pointerId: 32, from: [0.2, 0.4], to: [0.8, 0.4] })
  await page.click('[data-tool="pen"]')
  await waitStrokes(page, 2)
  await thumbMenu(page, "p1", "add-lined")
  await page.waitForFunction(() => document.querySelectorAll(".content .page").length === 4)
  await thumbMenu(page, "p2", "rotate-right")
  await thumbMenu(page, "p3", "delete")
  await page.waitForSelector(".ask-dialog[open]", { timeout: 3000 })
  await answerAsk(page)
  await page.waitForFunction(() => document.querySelectorAll(".content .page").length === 3)
  const ids34 = await pageIds(page)
  const panelExport = await exportFromPanel("export-from-panel")
  const note34 = (await page.textContent(".export-note")) ?? ""
  expect(panelExport.fileName === "export-3-pages (ink).pdf" && note34 === 'Exported "export-3-pages (ink).pdf".', `${name}: 34a Export in the tool panel downloads "name (ink).pdf" and says so`, `file "${panelExport.fileName}", note "${note34}"`)
  const pages34 = await readExport(panelExport.bytes)
  const [p1, p2, p3] = pages34
  const ink34 = !!p1 && / c\n/.test(p1.content) && /\/GInk[-\d]* gs/.test(p1.content) && /1 J\n1 j/.test(p1.content) && /\nS\n?/.test(p1.content)
  const lined34 = !!p2 && /RG 0\.6 w/.test(p2.content) && / l\n/.test(p2.content) && !/ c\n/.test(p2.content)
  expect(
    pages34.length === 3 && pages34.every((p) => p.width === 612 && p.height === 792) && pages34.map((p) => p.rotation).join(",") === "0,0,90" && ink34 && lined34 && !!p3 && !/ c\n/.test(p3.content),
    `${name}: 34b the file has 3 pages (page 1, the lined page, page 2 turned 90 degrees), the ink of page 1 is path data, and the deleted page is gone`,
    `${pages34.length} pages, sizes ${pages34.map((p) => `${p.width}x${p.height}`).join(" ")}, turns ${pages34.map((p) => p.rotation).join(",")}, ink ${ink34}, lined ${lined34}, page ids ${ids34.join(",")}`,
  )
  const stored34 = await storedPdfs(page)
  expect(stored34.every((entry) => entry.key === entry.sha) && stored34.some((entry) => entry.key === sha(source)), `${name}: 34c the original PDF keeps its SHA-256 in the storage after Export`, `${stored34.length} stored PDFs`)
  expect((await heightOf(page, ".export-button")) >= 44, `${name}: 34d the Export button is at least 44 px high`, `${await heightOf(page, ".export-button")} px`)
  await page.setViewportSize({ width: 768, height: 1024 })
  await page.waitForTimeout(300)
  await shot(page, "30-export-768")
  await page.setViewportSize({ width: 1180, height: 820 })
  await page.waitForTimeout(300)
  await shot(page, "31-export-1180")
  await page.setViewportSize(home)
  await page.waitForTimeout(300)

  // 35. Read the file back with the viewer: the pages, the text of an original
  // page, the ink in the page and a picture of page 1.
  await closePanels()
  await backToList()
  await page.setInputFiles("input.file-input", { name: "exported-from-panel.pdf", mimeType: "application/pdf", buffer: panelExport.bytes })
  await page.waitForSelector(row("exported-from-panel"))
  const detail35 = await page.textContent(`${row("exported-from-panel")} .row-detail`)
  await openFile("exported-from-panel")
  await waitRendered(page)
  await page.waitForFunction(() => document.querySelectorAll(".content .page").length === 3)
  const ids35 = await pageIds(page)
  const shape35 = await page.evaluate(() => [...document.querySelectorAll(".content .page")].sort((a, b) => Number(a.dataset.page) - Number(b.dataset.page)).map((n) => (n.getBoundingClientRect().width > n.getBoundingClientRect().height ? "landscape" : "portrait")))
  const pen35 = await pdfPixel(page, ids35[0], [0.5, 0.3])
  const highlight35 = await pdfPixel(page, ids35[0], [0.5, 0.4])
  expect(detail35 === "3 pages" && shape35.join(",") === "portrait,portrait,landscape", `${name}: 35a the viewer opens the file with 3 pages, and page 3 is turned`, `"${detail35}", ${shape35.join(",")}`)
  // WHY loose limits: earlier steps changed the pen color and the highlighter color.
  expect(before34[0] > 700 && before34[1] > 700 && pen35 < 450 && highlight35 < 740 && highlight35 > pen35, `${name}: 35b the pen and the highlighter are in the page of the file at the places of the strokes`, `pen ${before34[0]} -> ${pen35}, highlighter ${before34[1]} -> ${highlight35} (white is 765)`)
  const lined35 = await pdfNonWhite(page, ids35[1])
  expect(lined35 > 300, `${name}: 35c the lined page has its lines in the file`, `${lined35} pixels that are not white`)
  await openTool()
  const waitTotal = (total) => page.waitForFunction((total) => document.querySelector(".search-count")?.dataset.total === String(total), total, { timeout: 8000 }).then(() => true).catch(() => false)
  await page.fill(".search-field", "alpha")
  const alpha35 = await waitTotal(1)
  await page.fill(".search-field", "beta")
  const beta35 = await waitTotal(1)
  await page.fill(".search-field", "gamma")
  const gamma35 = await waitTotal(0)
  expect(alpha35 && beta35 && gamma35, `${name}: 35d the text of the kept pages stays searchable and the text of the deleted page is gone`, `alpha ${alpha35}, beta ${beta35}, gamma none ${gamma35}`)
  await page.fill(".search-field", "")
  await closePanels()
  const pictureFile = path.join(LOG_DIR, `editor-${name}-export-page-1.png`)
  await page.locator(`.page[data-page-id="${ids35[0]}"]`).screenshot({ path: pictureFile })
  console.log(`      picture ${pictureFile}`)
  await backToList()

  // 36. Export from the "..." menu of a file row.
  const rowFile = path.join(LOG_DIR, `editor-${name}-export-from-row.pdf`)
  const fromRow = await saveDownload(page, () => rowMenu(page, row("export-3-pages"), "Export"), rowFile)
  const pages36 = await readExport(fromRow.bytes)
  await page.waitForFunction(() => document.querySelector("#message")?.textContent?.includes('Exported "export-3-pages (ink).pdf"'), null, { timeout: 5000 }).catch(() => undefined)
  const message36 = (await page.textContent("#message")) ?? ""
  expect(fromRow.fileName === "export-3-pages (ink).pdf" && pages36.length === 3 && pages36.map((p) => p.rotation).join(",") === "0,0,90" && message36.includes('Exported "export-3-pages (ink).pdf"'), `${name}: 36 Export in the "..." menu of a file row downloads the same pages`, `file "${fromRow.fileName}", ${pages36.length} pages, message "${message36}"`)

  // 37. Lock does not block Export.
  await openFile("export-3-pages")
  await page.click('[data-action="lock"]')
  const locked37 = await page.evaluate(() => document.querySelector(".pdf-view")?.dataset.locked)
  const lockFile = path.join(LOG_DIR, `editor-${name}-export-locked.pdf`)
  await openTool()
  const locked = await saveDownload(page, () => page.click('[data-action="export"]'), lockFile)
  expect(locked37 === "true" && (await readExport(locked.bytes)).length === 3, `${name}: 37 with Lock on the Export button still works`, `locked ${locked37}, file "${locked.fileName}"`)
  await page.click('[data-action="lock"]')
  await closePanels()
  await backToList()

  // 38. New notebook: the dialog, a lined notebook with ink, the "+" at the end,
  // a grid notebook, and the export of the notebook.
  await page.click('[data-action="new-notebook"]')
  await page.waitForSelector(".notebook-dialog[open]")
  const kinds38 = await page.$$eval('.notebook-dialog input[name="notebook-kind"]', (nodes) => nodes.map((n) => `${n.dataset.kind}${n.checked ? "*" : ""}`).join(","))
  const small38 = await page.$$eval(".notebook-dialog .ask-kind, .notebook-dialog .ask-input, .notebook-dialog .ask-buttons button", (nodes) => nodes.filter((n) => n.getBoundingClientRect().height < 44).map((n) => n.className))
  await page.setViewportSize({ width: 768, height: 1024 })
  await page.waitForTimeout(200)
  await shot(page, "32-notebook-dialog-768")
  await page.setViewportSize({ width: 1180, height: 820 })
  await page.waitForTimeout(200)
  await shot(page, "33-notebook-dialog-1180")
  await page.setViewportSize(home)
  expect(kinds38 === "lined*,grid,blank" && small38.length === 0, `${name}: 38a the notebook dialog asks a name and a page kind (lined by default), and every control is at least 44 px high`, `kinds ${kinds38}, small ${JSON.stringify(small38)}`)
  await page.fill(".notebook-dialog .ask-input", "Maths notes")
  await page.click('.notebook-dialog [data-action="ok"]')
  await page.waitForSelector(row("Maths notes"))
  const detail38 = await page.textContent(`${row("Maths notes")} .row-detail`)
  await openFile("Maths notes")
  await waitRendered(page)
  const ratio38 = await page.evaluate(() => {
    const box = document.querySelector('.page[data-page="1"]').getBoundingClientRect()
    return box.width / box.height
  })
  const lines38 = await pdfNonWhite(page, "p1")
  expect(detail38 === "1 page" && Math.abs(ratio38 - 595.28 / 841.89) < 0.01 && lines38 > 300, `${name}: 38b the lined notebook is a 1-page A4 PDF with lines in the page`, `"${detail38}", ratio ${ratio38.toFixed(4)} (A4 is ${(595.28 / 841.89).toFixed(4)}), ${lines38} line pixels`)
  await ensureSide(page)
  const addTitle38 = await page.getAttribute('[data-action="add-page"]', "title")
  await page.click('[data-action="add-page"]')
  await page.waitForFunction(() => document.querySelectorAll(".content .page").length === 2)
  const ids38 = await pageIds(page)
  await page.waitForFunction((id) => document.querySelector(`.page[data-page-id="${id}"]`)?.dataset.kind === "lined", ids38[1], { timeout: 5000 }).catch(() => undefined)
  const kind38 = await page.getAttribute(`.page[data-page-id="${ids38[1]}"]`, "data-kind")
  expect(addTitle38 === "Add a lined page at the end" && kind38 === "lined", `${name}: 38c the "+" at the end of the Pages tab adds a page of the kind of the notebook`, `title "${addTitle38}", new page kind ${kind38}`)
  await closePanels()
  await goToNumber(page, 1)
  await page.click('[data-tool="pen"]')
  await drag(page, { pointerType: "pen", pointerId: 33, from: [0.2, 0.3], to: [0.8, 0.3] })
  await waitStrokes(page, 1)
  const book = await exportFromPanel("export-notebook")
  const pages38 = await readExport(book.bytes)
  expect(book.fileName === "Maths notes (ink).pdf" && pages38.length === 2 && pages38.every((p) => p.width === 595.28 && p.height === 841.89) && / c\n/.test(pages38[0]?.content ?? "") && /RG 0\.6 w/.test(pages38[1]?.content ?? ""), `${name}: 38d Export of the notebook gives 2 A4 pages with the ink and the lines as path data`, `file "${book.fileName}", ${pages38.map((p) => `${p.width}x${p.height}`).join(" ")}`)
  await closePanels()
  await backToList()
  await page.click('[data-action="new-notebook"]')
  await page.waitForSelector(".notebook-dialog[open]")
  await page.fill(".notebook-dialog .ask-input", "Grid book")
  await page.check('.notebook-dialog input[data-kind="grid"]')
  await page.click('.notebook-dialog [data-action="ok"]')
  await page.waitForSelector(row("Grid book"))
  await openFile("Grid book")
  await waitRendered(page)
  const grid38 = await pdfNonWhite(page, "p1")
  await ensureSide(page)
  const gridTitle = await page.getAttribute('[data-action="add-page"]', "title")
  expect(grid38 > 300 && gridTitle === "Add a grid page at the end", `${name}: 38e a grid notebook has grid lines and its "+" adds a grid page`, `${grid38} line pixels, title "${gridTitle}"`)
  await closePanels()
  await backToList()
  const stored38 = await storedPdfs(page)
  expect(stored38.every((entry) => entry.key === entry.sha), `${name}: 38f every stored PDF still has its SHA-256 as its key`, `${stored38.length} stored PDFs`)
}

// ---- One browser -----------------------------------------------------------------

// What the list order and list search steps need (unit 4.13): the hub, the shot names and the helpers.
const listOrderContext = (name) => ({
  expect,
  base: BASE,
  hubHttp: `http://127.0.0.1:${HTTP_PORT}`,
  hubWs: `ws://127.0.0.1:${HTTP_PORT}/sync`,
  shotFile: (label) => path.join(LOG_DIR, `editor-${name}-${label}.png`),
  kit,
})

async function checkBrowser(name, launcher, launchOptions) {
  console.log(`\n--- ${name} ---`)
  const browser = await launcher.launch(launchOptions)
  const shot = async (page, label) => {
    const file = path.join(LOG_DIR, `editor-${name}-${label}.png`)
    await page.screenshot({ path: file })
    console.log(`      screenshot ${file}`)
  }
  try {
    // WHY before the first context: the diagrams steps make their own contexts
    // (two devices) and start fake OpenChamber servers and two bridges (unit 4.8).
    // `X_PDF_CHECK_ONLY=diagrams pnpm check:editor` runs them alone.
    // `X_PDF_CHECK_ONLY=diagram-tools` runs the steps of unit 4.9 (the x-pdf tools in a diagram).
    // `X_PDF_CHECK_ONLY=polish6` runs the steps of unit 4.10 (below).
    if (process.env.X_PDF_CHECK_ONLY === "diagrams" || process.env.X_PDF_CHECK_ONLY === "diagram-tools") {
      const run = process.env.X_PDF_CHECK_ONLY === "diagram-tools" ? checkDiagramTools : checkDiagrams
      await run(name, browser, {
        expect,
        base: BASE,
        hubHttp: `http://127.0.0.1:${HTTP_PORT}`,
        hubWs: `ws://127.0.0.1:${HTTP_PORT}/sync`,
        shotFile: (label) => path.join(LOG_DIR, `editor-${name}-${label}.png`),
        distDir: DIST_DIR,
        // The hub stops while the work runs, like a Wi-Fi that is gone. It starts again on the same data.
        withHubOff: async (work) => {
          await stopServer()
          try {
            await work()
          } finally {
            server = await startServer()
          }
        },
      })
      return
    }
    // `X_PDF_CHECK_ONLY=list-order` runs the steps of unit 4.13 (tags on Diagrams folders, the drop line,
    // the order of folders and PDFs, the step of 44 px). It makes its own contexts, like the diagram steps.
    // The full check runs it at the end (below).
    if (process.env.X_PDF_CHECK_ONLY === "list-order") {
      await checkListOrder(name, browser, listOrderContext(name))
      return
    }
    // `X_PDF_CHECK_ONLY=list-search` runs the content search of the file list (unit 4.13, part 3).
    if (process.env.X_PDF_CHECK_ONLY === "list-search") {
      await checkListSearch(name, browser, listOrderContext(name))
      return
    }
    // `X_PDF_CHECK_ONLY=figures` runs the PNG figure steps of unit 4.14 (the Figures part, the ink, the copy "name (ink).png").
    if (process.env.X_PDF_CHECK_ONLY === "figures") {
      await checkFigures(name, browser, listOrderContext(name))
      return
    }
    // `X_PDF_CHECK_ONLY=visual-issues` runs the whole of unit 4.11: the visual issue tool here, then the
    // pen taps (pen-bars) and the tint (tint) below. The tool makes its own contexts, like the diagram steps.
    // `X_PDF_CHECK_ONLY=issue-picture` runs only the ink in the picture (P12, unit 4.12 part D).
    if (process.env.X_PDF_CHECK_ONLY === "visual-issues" || process.env.X_PDF_CHECK_ONLY === "issue-picture") {
      await checkVisualIssues(name, browser, {
        expect,
        base: BASE,
        hubHttp: `http://127.0.0.1:${HTTP_PORT}`,
        hubWs: `ws://127.0.0.1:${HTTP_PORT}/sync`,
        shotFile: (label) => path.join(LOG_DIR, `editor-${name}-${label}.png`),
        distDir: DIST_DIR,
        kit: {
          ...kit,
          withServerOff: async (work) => {
            await stopServer()
            try {
              await work()
            } finally {
              server = await startServer()
            }
          },
        },
      })
      if (process.env.X_PDF_CHECK_ONLY === "issue-picture") return
    }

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
    const pictureKit = { ...kit, withServerOff: async (work) => {
      offlineAttempt = true
      await stopServer()
      try { await work() } finally { server = await startServer(); offlineAttempt = false }
    } }
    await page.goto(`${BASE}/`)
    await page.waitForSelector("body[data-ready='1']", { timeout: 20_000 })
    expect((await page.locator(".row.file, .row.group").count()) === 0, `${name}: 1 the file list is empty`)

    // WHY: a run of the steps of one file only, to repair that file fast.
    // `X_PDF_CHECK_ONLY=lasso pnpm check:editor` runs the steps of unit 2.2 alone.
    // `X_PDF_CHECK_ONLY=text` runs the steps of unit 3.1 alone.
    // `X_PDF_CHECK_ONLY=picture`, `recent` and `polish3` run the steps of units 3.2, 4.1 and 4.2 alone.
    // `X_PDF_CHECK_ONLY=sweep` runs only the visual sweep of unit 4.2.
    if (process.env.X_PDF_CHECK_ONLY === "lasso") {
      await checkLasso(name, page, shot, kit)
      expect(problems.length === 0, `${name}: no page error, console error or console warning`, problems.join(" | "))
      return
    }
    if (process.env.X_PDF_CHECK_ONLY === "text") {
      await checkText(name, page, shot, kit)
      expect(problems.length === 0, `${name}: no page error, console error or console warning`, problems.join(" | "))
      return
    }
    if (process.env.X_PDF_CHECK_ONLY === "picture") {
      await checkPicture(name, page, shot, pictureKit)
      expect(problems.length === 0, `${name}: no page error, console error or console warning`, problems.join(" | "))
      return
    }
    if (process.env.X_PDF_CHECK_ONLY === "recent") {
      await checkRecent(name, page, shot, kit, context)
      expect(problems.length === 0, `${name}: no page error, console error or console warning`, problems.join(" | "))
      return
    }
    if (process.env.X_PDF_CHECK_ONLY === "sweep") {
      await checkSweep(name, page, shot, kit)
      expect(problems.length === 0, `${name}: no page error, console error or console warning`, problems.join(" | "))
      return
    }
    if (process.env.X_PDF_CHECK_ONLY === "polish3") {
      await checkPolish3(name, page, shot, kit)
      expect(problems.length === 0, `${name}: no page error, console error or console warning`, problems.join(" | "))
      return
    }
    if (process.env.X_PDF_CHECK_ONLY === "polish4") {
      await checkPolish4(name, page, shot, kit)
      expect(problems.length === 0, `${name}: no page error, console error or console warning`, problems.join(" | "))
      return
    }
    if (process.env.X_PDF_CHECK_ONLY === "pen") {
      await checkPen(name, page, shot, kit)
      expect(problems.length === 0, `${name}: no page error, console error or console warning`, problems.join(" | "))
      return
    }
    if (process.env.X_PDF_CHECK_ONLY === "polish5") {
      await checkPolish5(name, page, shot, kit)
      expect(problems.length === 0, `${name}: no page error, console error or console warning`, problems.join(" | "))
      return
    }
    if (process.env.X_PDF_CHECK_ONLY === "polish6") {
      await checkPolish6(name, page, shot, kit)
      expect(problems.length === 0, `${name}: no page error, console error or console warning`, problems.join(" | "))
      return
    }
    // `X_PDF_CHECK_ONLY=pen-bars` runs the pen taps on the bars of unit 4.11 alone.
    if (process.env.X_PDF_CHECK_ONLY === "pen-bars" || process.env.X_PDF_CHECK_ONLY === "visual-issues") {
      await checkPenBars(name, page, shot, kit)
      if (process.env.X_PDF_CHECK_ONLY === "pen-bars") {
        expect(problems.length === 0, `${name}: no page error, console error or console warning`, problems.join(" | "))
        return
      }
    }
    // `X_PDF_CHECK_ONLY=tint` runs the tint block and the folder icon of unit 4.11 alone.
    if (process.env.X_PDF_CHECK_ONLY === "tint" || process.env.X_PDF_CHECK_ONLY === "visual-issues") {
      await checkTintBlock(name, page, shot, kit, offlineContext)
      expect(problems.length === 0, `${name}: no page error, console error or console warning`, problems.join(" | "))
      return
    }
    if (process.env.X_PDF_CHECK_ONLY === "scribble") {
      await checkScribble(name, page, shot, kit)
      expect(problems.length === 0, `${name}: no page error, console error or console warning`, problems.join(" | "))
      return
    }
    // `X_PDF_CHECK_ONLY=shape-resize` runs the resize after hold to shape of unit 4.12 alone.
    // The steps in a diagram run with `X_PDF_CHECK_ONLY=diagram-tools`.
    if (process.env.X_PDF_CHECK_ONLY === "shape-resize") {
      await checkShapeResize(name, page, shot, kit)
      expect(problems.length === 0, `${name}: no page error, console error or console warning`, problems.join(" | "))
      return
    }
    // `X_PDF_CHECK_ONLY=build-badge` runs the build commit on the top bar of unit 4.12 part B alone.
    // The list, PDF and real worker steps run on this page. The fake worker steps and the diagram
    // steps make their own contexts. WHY after the page steps: they add a PDF and a fake Mac to the
    // hub, and step 1 of the page needs an empty list. The full check runs the fake worker steps only.
    if (process.env.X_PDF_CHECK_ONLY === "build-badge") {
      await checkBuildBadge(name, page, shot, kit, { distDir: DIST_DIR })
      expect(problems.length === 0, `${name}: no page error, console error or console warning`, problems.join(" | "))
      const badgeContext = {
        expect,
        base: BASE,
        hubHttp: `http://127.0.0.1:${HTTP_PORT}`,
        hubWs: `ws://127.0.0.1:${HTTP_PORT}/sync`,
        shotFile: (label) => path.join(LOG_DIR, `editor-${name}-${label}.png`),
        kit,
      }
      await checkBuildBadgeFake(name, browser, badgeContext)
      await checkBuildBadgeDiagram(name, browser, badgeContext)
      return
    }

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
    await page.click('.pin[data-color="#1f4fbf"]')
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
    // WHY no wait: the double tap undoes at once (Q-A 19.2 line 1).
    const after8a = await waitStrokes(page, 3)
    expect(after8a === 3, `${name}: 8a a two-finger double tap undoes at once`, `count ${after8a}`)
    await fingerTaps(page, 2, 3)
    const after8b = await waitStrokes(page, 4)
    expect(after8b === 4, `${name}: 8b a three-finger double tap redoes`, `count ${after8b}`)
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

    // 10b. Q-A 17.6: a pinch where one finger lifts first. The zoom must end,
    // so the pages that scroll into view render again at the new zoom.
    // WHY: before the fix every page except the shown one stayed white.
    const zoomOf = () => page.evaluate(() => Number(document.querySelector(".pdf-view").dataset.zoom))
    const zoom10b = await zoomOf()
    await twoFingerMove(page, { from: [-60, 60], to: [-120, 120], liftFirst: true })
    const zoom10b2 = await zoomOf()
    await page.waitForTimeout(2000)
    await page.evaluate(() => {
      const scroller = document.querySelector(".scroller")
      scroller.scrollTop = scroller.scrollHeight
    })
    const lastFits = await page
      .waitForFunction(() => {
        const last = [...document.querySelectorAll(".page")].at(-1)
        const canvas = last?.querySelector("canvas.page-pdf")
        return Boolean(last && canvas && last.dataset.rendered === "1" && canvas.width > 0 && Math.abs(canvas.width / devicePixelRatio - last.getBoundingClientRect().width) < 3)
      }, null, { timeout: 10_000 })
      .then(() => true)
      .catch(() => false)
    expect(zoom10b2 > zoom10b * 1.2 && lastFits, `${name}: 10b after a pinch that lifts one finger first, the last page renders at the new zoom`, `zoom ${zoom10b} -> ${zoom10b2}, last page rendered ${lastFits}`)
    await page.click('[data-action="fit"]')
    await page.waitForTimeout(300)

    // 10c. Q-A 17.6 "Make scrolling works for both 1 or 2 fingers": two
    // fingers that move together scroll and do not zoom.
    await page.evaluate(() => (document.querySelector(".scroller").scrollTop = 0))
    await page.waitForTimeout(100)
    const zoom10c = await zoomOf()
    const top10c = await page.evaluate(() => document.querySelector(".scroller").scrollTop)
    await twoFingerMove(page, { from: [-60, 60], to: [-60, 60], dy: -200 })
    const zoom10c2 = await zoomOf()
    const top10c2 = await page.evaluate(() => document.querySelector(".scroller").scrollTop)
    expect(zoom10c2 === zoom10c && top10c2 > top10c + 100, `${name}: 10c two fingers that move together scroll and do not zoom`, `zoom ${zoom10c} -> ${zoom10c2}, scrollTop ${top10c} -> ${top10c2}`)
    // WHY the wait: the scroll moves on with its inertia for about 1.5 s.
    await page.waitForTimeout(2000)
    await page.evaluate(() => (document.querySelector(".scroller").scrollTop = 0))
    await page.waitForTimeout(100)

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

    // ---- Unit 1.4 ---------------------------------------------------------------

    // 14. The size slider sets the width of the next stroke of each tool and
    // the reach of the eraser. Old strokes keep their width.
    await page.click(`${fileRow} .row-main`)
    await waitRendered(page)
    const count14 = await waitStrokes(page, 4)
    await page.click('[data-tool="pen"]')
    const oldPen = await inkThickness(page, 0.3, 0.35)
    const pen14 = await tapSlider(page, 1)
    await drag(page, { pointerType: "pen", pointerId: 51, from: [0.2, 0.62], to: [0.8, 0.62] })
    const newPen = await inkThickness(page, 0.5, 0.62)
    const oldPenAfter = await inkThickness(page, 0.3, 0.35)
    expect(pen14 === 8 && newPen >= oldPen * 3 && oldPenAfter === oldPen && (await waitStrokes(page, count14 + 1)) === count14 + 1, `${name}: 14a the slider sets the pen size of the next stroke, and old strokes keep their width`, `size ${pen14}, new ${newPen} px, old ${oldPen} -> ${oldPenAfter} px`)
    await page.click('[data-tool="highlighter"]')
    const oldMarker = await inkThickness(page, 0.3, 0.45)
    const marker14 = await tapSlider(page, 0)
    await drag(page, { pointerType: "pen", pointerId: 52, from: [0.2, 0.72], to: [0.8, 0.72] })
    const newMarker = await inkThickness(page, 0.5, 0.72)
    const oldMarkerAfter = await inkThickness(page, 0.3, 0.45)
    expect(marker14 === 4 && newMarker > 0 && newMarker * 2 <= oldMarker && oldMarkerAfter === oldMarker, `${name}: 14b the slider sets the highlighter size of the next stroke`, `size ${marker14}, new ${newMarker} px, old ${oldMarker} -> ${oldMarkerAfter} px`)
    // The eraser passes 25 CSS px below the wide pen stroke of 14a.
    await page.click('[data-tool="eraser"]')
    const small14 = await tapSlider(page, 0)
    const before14 = await waitStrokes(page, count14 + 2)
    await drag(page, { pointerType: "pen", pointerId: 53, from: [0.35, 0.645], to: [0.65, 0.645] })
    const afterSmall = await strokeCount(page)
    const big14 = await tapSlider(page, 1)
    await drag(page, { pointerType: "pen", pointerId: 54, from: [0.35, 0.645], to: [0.65, 0.645] })
    await page.waitForTimeout(200)
    const afterBig = await strokeCount(page)
    expect(small14 === 4 && big14 === 40 && afterSmall === before14 && afterBig !== before14, `${name}: 14c the slider sets the reach of the eraser`, `size 4: ${before14} -> ${afterSmall} strokes, size 40: -> ${afterBig} strokes`)
    await page.keyboard.press("Meta+z")
    await page.click('[data-tool="pen"]')
    await tapSlider(page, 0.2)
    await shot(page, "5-size-slider")

    // 15. Q-A 6.2 for the slider: after a finger tap on the slider, a stylus
    // that Safari reports as a touch (0.5 px) draws and does not scroll.
    const count15 = await strokeCount(page)
    const pen15 = await tapSlider(page, 0.5, "touch")
    const state15 = await page.evaluate(() => {
      const ids = [1, 2, 3, 4, 5, 6, 7, 8, 9, 31]
      const captured = ids.some((id) => document.querySelector(".scroller").hasPointerCapture(id) || document.querySelector(".size-slider").hasPointerCapture(id))
      return { focus: document.activeElement?.className ?? "none", captured }
    })
    const top15 = await page.evaluate(() => document.querySelector(".scroller").scrollTop)
    await drag(page, { pointerType: "touch", pointerId: 55, size: 0.5, from: [0.2, 0.8], to: [0.8, 0.78] })
    const after15 = await waitStrokes(page, count15 + 1)
    const top15b = await page.evaluate(() => document.querySelector(".scroller").scrollTop)
    expect(pen15 > 0 && !state15.focus.includes("size-slider") && !state15.captured && after15 === count15 + 1 && top15b === top15, `${name}: 15 after a finger tap on the slider a 0.5 px touch contact draws and does not scroll`, `size ${pen15}, focus "${state15.focus}", captured ${state15.captured}, count ${count15} -> ${after15}, scrollTop ${top15} -> ${top15b}`)

    // 16. Lock: the pen tools hide, a pen or mouse drag scrolls and draws
    // nothing, undo does nothing. Lock stays after a reload.
    await page.click('[data-action="lock"]')
    const hidden16 = !(await isShown(page, '[data-tool="pen"]')) && !(await isShown(page, '[data-action="undo"]')) && !(await isShown(page, ".size-slider")) && !(await isShown(page, ".color-button")) && !(await isShown(page, ".pin"))
    const count16 = await strokeCount(page)
    const top16 = await page.evaluate(() => document.querySelector(".scroller").scrollTop)
    await drag(page, { pointerType: "pen", pointerId: 56, from: [0.5, 0.6], to: [0.5, 0.45] })
    const top16b = await page.evaluate(() => document.querySelector(".scroller").scrollTop)
    await page.waitForTimeout(2000)
    await page.evaluate(() => (document.querySelector(".scroller").scrollTop = 0))
    await drag(page, { pointerType: "mouse", pointerId: 1, from: [0.5, 0.6], to: [0.5, 0.45] })
    const top16c = await page.evaluate(() => document.querySelector(".scroller").scrollTop)
    await page.waitForTimeout(2000)
    await page.evaluate(() => (document.querySelector(".scroller").scrollTop = 0))
    await page.keyboard.press("Meta+z")
    await twoFingerTaps(page, 2)
    await page.waitForTimeout(TAP_WAIT_MS)
    const after16 = await strokeCount(page)
    expect(hidden16, `${name}: 16a Lock hides the tools, the colors, the slider and Undo`)
    expect(top16b > top16 + 50 && top16c > 50 && after16 === count16, `${name}: 16b with Lock a pen or mouse drag scrolls and draws nothing, Cmd+Z and a two-finger double tap undo nothing`, `pen scrollTop ${top16} -> ${top16b}, mouse scrollTop 0 -> ${top16c}, strokes ${count16} -> ${after16}`)
    await shot(page, "6-lock")
    await page.reload()
    await page.waitForSelector("body[data-ready='1']", { timeout: 20_000 })
    await waitRendered(page)
    const locked16 = await page.evaluate(() => document.querySelector(".pdf-view")?.dataset.locked)
    expect(locked16 === "true" && !(await isShown(page, '[data-tool="pen"]')), `${name}: 16c Lock stays after a reload`, `data-locked ${locked16}`)
    await page.click('[data-action="lock"]')

    // 17. Hide the toolbar. It stays hidden after a reload. The round button
    // shows it again. The pen still draws while the toolbar is hidden.
    await page.click('[data-action="hide-toolbar"]')
    const count17 = await strokeCount(page)
    await drag(page, { pointerType: "pen", pointerId: 57, from: [0.2, 0.85], to: [0.8, 0.85] })
    const after17 = await waitStrokes(page, count17 + 1)
    await page.reload()
    await page.waitForSelector("body[data-ready='1']", { timeout: 20_000 })
    await waitRendered(page)
    const bar17 = await isShown(page, ".view-bar")
    const round17 = await page.evaluate(() => {
      const box = document.querySelector('[data-action="show-toolbar"]')?.getBoundingClientRect()
      return box ? { w: Math.round(box.width), h: Math.round(box.height), right: Math.round(innerWidth - box.right), top: Math.round(box.top) } : null
    })
    await shot(page, "7-toolbar-hidden")
    await page.click('[data-action="show-toolbar"]')
    const bar17b = await isShown(page, ".view-bar")
    const round17b = await isShown(page, '[data-action="show-toolbar"]')
    expect(after17 === count17 + 1 && !bar17 && round17 !== null && round17.w <= 48 && round17.right < 24 && round17.top < 40 && bar17b && !round17b, `${name}: 17 the toolbar hides, stays hidden after a reload, and the round button shows it again`, `stroke ${count17} -> ${after17}, round button ${JSON.stringify(round17)}, toolbar after a tap ${bar17b}`)
    await page.click('[data-action="back"]')
    await page.waitForSelector(fileRow)

    // 18. Settings: the search box filters. The UI scale changes the size of
    // the toolbar and the list, and stays after a reload.
    const size18 = async () => ({ button: await heightOf(page, '[data-action="new-group"]'), row: await heightOf(page, fileRow) })
    const base18 = await size18()
    await page.click('.list-bar [data-action="settings"]')
    await page.waitForSelector(".settings-dialog[open]")
    const tabs18 = await page.$$eval(".settings-tab", (nodes) => nodes.map((n) => n.dataset.section).join(","))
    await page.fill('[data-action="settings-search"]', "scale")
    const found18 = await page.$$eval(".settings-pane .settings-block", (nodes) => nodes.map((n) => n.dataset.section).join(","))
    await page.fill('[data-action="settings-search"]', "zzzz")
    const empty18 = (await page.textContent(".settings-empty").catch(() => "")) ?? ""
    await page.fill('[data-action="settings-search"]', "")
    expect(tabs18 === "display,toolbar,sync,storage,issues,about" && found18 === "display" && empty18.startsWith("No match"), `${name}: 18a the Settings search filters the sections`, `tabs ${tabs18}, "scale" shows ${found18}, "zzzz" shows "${empty18}"`)
    // The value of a line of Settings, after "..." (it loads) goes away.
    const lineValue = async (line) => {
      const selector = `[data-line="${line}"] .settings-value`
      await page.waitForFunction((s) => (document.querySelector(s)?.textContent ?? "...") !== "...", selector, { timeout: 5000 }).catch(() => undefined)
      return page.textContent(selector)
    }
    await page.click('.settings-tab[data-section="storage"]')
    const kept18 = await lineValue("storage-kept")
    await page.click('.settings-tab[data-section="about"]')
    const version18 = await lineValue("about-version")
    const build18 = await lineValue("about-build")
    expect(Boolean(kept18) && kept18 !== "..." && version18 === "0.1.0" && /^[0-9a-f]{16}$/.test(build18 ?? ""), `${name}: 18b Storage and About show their facts`, `kept "${kept18}", version ${version18}, service worker build "${build18}"`)
    await page.click('.settings-tab[data-section="display"]')
    await page.click('[data-action="ui-scale-down"]')
    await page.click('[data-action="ui-scale-down"]')
    const label80 = await page.textContent('[data-line="ui-scale"]')
    await shot(page, "8-settings-80")
    await page.click('[data-action="close-settings"]')
    await page.reload()
    await page.waitForSelector("body[data-ready='1']", { timeout: 20_000 })
    await page.waitForSelector(fileRow)
    const small18 = await size18()
    await page.click('.list-bar [data-action="settings"]')
    await page.waitForSelector(".settings-dialog[open]")
    for (let i = 0; i < 7; i++) await page.click('[data-action="ui-scale-up"]')
    const label150 = await page.textContent('[data-line="ui-scale"]')
    await shot(page, "9-settings-150")
    await page.click('[data-action="close-settings"]')
    const big18 = await size18()
    const ratio = (a, b) => (b > 0 ? a / b : 0)
    const r80 = ratio(small18.button, base18.button)
    const r150 = ratio(big18.button, base18.button)
    const rows80 = ratio(small18.row, base18.row)
    const rows150 = ratio(big18.row, base18.row)
    expect(label80 === "80%" && label150 === "150%" && r80 > 0.72 && r80 < 0.88 && r150 > 1.35 && r150 < 1.65 && rows80 < 0.9 && rows150 > 1.3, `${name}: 18c the UI scale 80% and 150% sizes the toolbar and the list, and stays after a reload`, `button x${r80.toFixed(2)} and x${r150.toFixed(2)}, row x${rows80.toFixed(2)} and x${rows150.toFixed(2)}`)
    await page.click('.list-bar [data-action="settings"]')
    await page.click('[data-action="ui-scale-reset"]')
    await page.click('[data-action="close-settings"]')
    const back18 = ratio(await heightOf(page, '[data-action="new-group"]'), base18.button)
    expect(Math.abs(back18 - 1) < 0.02, `${name}: 18d the UI scale goes back to 100%`, `button x${back18.toFixed(2)}`)

    // 19. The file list: icons, the first-page picture, the date, color
    // tags and their filter, the name search, and 3 levels of groups.
    await page.setViewportSize(name === "webkit" ? { width: 768, height: 1024 } : { width: 1180, height: 820 })
    const icons19 = (await page.locator('.row.group[data-name="Work"] .row-icon svg').count()) === 1
    const thumb19 = await page
      .waitForSelector(`${fileRow} .thumb[data-thumb="1"] img`, { timeout: 15_000 })
      .then(() => true)
      .catch(() => false)
    const date19 = (await page.textContent(`${fileRow} .row-date`)) ?? ""
    expect(icons19 && thumb19 && /^Today \d\d:\d\d$/.test(date19), `${name}: 19a a group icon, the first-page picture and the date show`, `icon ${icons19}, picture ${thumb19}, date "${date19}"`)
    await rowMenu(page, fileRow, "Color tags")
    await page.click('.menu [data-item="tag-red"]')
    await page.click('.menu [data-item="tag-blue"]')
    await page.keyboard.press("Escape")
    await page.click(".list-title")
    await rowMenu(page, '.row.group[data-name="Work"]', "Color tags")
    await page.click('.menu [data-item="tag-green"]')
    await page.click(".list-title")
    const tags19 = await page.$$eval(`${fileRow} .tag-dot`, (nodes) => nodes.map((n) => n.dataset.tag).join(","))
    await page.click('.tag-filter-dot[data-tag="red"]')
    const red19 = await page.$$eval(".row.found", (nodes) => nodes.map((n) => `${n.dataset.name} in ${n.querySelector(".row-path")?.textContent}`).join("; "))
    await page.click('.tag-filter-dot[data-tag="green"]')
    const green19 = await page.$$eval(".row.found", (nodes) => nodes.map((n) => `${n.dataset.name} in ${n.querySelector(".row-path")?.textContent}`).join("; "))
    await page.click('.tag-filter-dot[data-tag="green"]')
    const tree19 = await page.locator(".row.found").count()
    expect(tags19 === "red,blue" && red19 === "sample-4-pages in Work" && green19 === "Work in Top level" && tree19 === 0, `${name}: 19b color tags show as dots and filter the list`, `dots ${tags19}, red: ${red19}, green: ${green19}`)
    await page.fill(".list-search", "SÁMPLE 4")
    const search19 = await page.$$eval(".row.found", (nodes) => nodes.map((n) => `${n.dataset.name} in ${n.querySelector(".row-path")?.textContent}`).join("; "))
    await page.click('.tag-filter-dot[data-tag="blue"]')
    const both19 = await page.locator(".row.found").count()
    await page.click('.tag-filter-dot[data-tag="yellow"]')
    const none19 = (await page.textContent(".rows .empty").catch(() => "")) ?? ""
    await page.click('.tag-filter-dot[data-tag="yellow"]')
    await page.fill(".list-search", "")
    expect(search19 === "sample-4-pages in Work" && both19 === 1 && none19 === "Nothing matches.", `${name}: 19c the name search ignores case and accents, shows the group path, and combines with the color filter`, `"SÁMPLE 4": ${search19}, with blue ${both19}, with yellow "${none19}"`)
    await rowMenu(page, '.row.group[data-name="Work"]', "New subgroup")
    await answerAsk(page, "Level 1")
    await rowMenu(page, '.row.group[data-name="Level 1"]', "New subgroup")
    await answerAsk(page, "Level 2")
    await rowMenu(page, '.row.group[data-name="Level 2"]', "New subgroup")
    await answerAsk(page, "Level 3")
    await page.waitForSelector('.row.group[data-name="Level 3"]')
    const indent19 = await page.evaluate(() => {
      const left = (n) => document.querySelector(`.row.group[data-name="${n}"] .row-icon`).getBoundingClientRect().left
      return [left("Level 1") - left("Work"), left("Level 3") - left("Work")].map(Math.round)
    })
    expect((await depthOf(page, '.row.group[data-name="Level 3"]')) === "3" && indent19[0] >= 40 && indent19[0] <= 48 && indent19[1] >= 120, `${name}: 19d nested groups step right per level (44 px since unit 4.13)`, `level 1 +${indent19[0]} px, level 3 +${indent19[1]} px`)
    await shot(page, "10-file-list")

    // 20. Drag to move: a long press and touch Pointer Events in WebKit (the
    // iPad), the mouse in Chromium (the Mac).
    const dragRow = (from, to) => (name === "webkit" ? touchDragRow(page, from, to) : mouseDragRow(page, from, to))
    const how = name === "webkit" ? "long press and touch" : "mouse"
    if (name === "webkit") {
      // A finger that moves at once scrolls and never starts a drag.
      await touchDragRow(page, fileRow, '.row.group[data-name="Level 3"]', 0)
      expect((await parentOf(page, fileRow)) === "Work", `${name}: 20a a finger swipe with no long press moves nothing`, `in ${await parentOf(page, fileRow)}`)
    }
    await dragRow(fileRow, '.row.group[data-name="Level 3"]')
    await page.waitForFunction((s) => document.querySelector(s)?.style.getPropertyValue("--depth") === "4", fileRow, { timeout: 3000 }).catch(() => undefined)
    expect((await parentOf(page, fileRow)) === "Level 3", `${name}: 20b a drag (${how}) moves the PDF into a group`, `in ${await parentOf(page, fileRow)}`)
    await dragRow('.row.group[data-name="Level 1"]', '.row.group[data-name="Level 3"]')
    expect((await parentOf(page, '.row.group[data-name="Level 1"]')) === "Work" && (await depthOf(page, '.row.group[data-name="Level 3"]')) === "3", `${name}: 20c a group into its own subgroup is refused`, `Level 1 in ${await parentOf(page, '.row.group[data-name="Level 1"]')}`)
    await dragRow('.row.group[data-name="Level 2"]', ".top-target")
    await page.waitForFunction(() => document.querySelector('.row.group[data-name="Level 2"]')?.style.getPropertyValue("--depth") === "0", null, { timeout: 3000 }).catch(() => undefined)
    expect((await parentOf(page, '.row.group[data-name="Level 2"]')) === "", `${name}: 20d a group dropped on Top level leaves all groups`, `Level 2 depth ${await depthOf(page, '.row.group[data-name="Level 2"]')}`)
    await dragRow(fileRow, ".top-target")
    await page.waitForFunction((s) => document.querySelector(s)?.style.getPropertyValue("--depth") === "0", fileRow, { timeout: 3000 }).catch(() => undefined)
    expect((await parentOf(page, fileRow)) === "", `${name}: 20e a PDF dropped on Top level leaves all groups`, `depth ${await depthOf(page, fileRow)}`)
    // WHY the wait: the list eats the click that comes right after a drop.
    await page.waitForTimeout(500)
    await page.click(`${fileRow} .row-main`)
    await waitRendered(page)
    const ink20 = await strokeCount(page)
    expect(ink20 > 0, `${name}: 20f the moved PDF opens with its ink`, `strokes ${ink20}`)
    await page.click('[data-action="back"]')

    // ---- Unit 1.5 ---------------------------------------------------------------

    await checkUnit15(name, page, shot)

    // ---- Unit 2.1 ---------------------------------------------------------------

    await checkUnit21(name, page, shot, context)
    await checkPolish2(name, page, shot, kit)

    // ---- Unit 2.2 ---------------------------------------------------------------

    await checkLasso(name, page, shot, kit)

    // ---- Unit 3.1 ---------------------------------------------------------------

    await checkText(name, page, shot, kit)
    await checkPicture(name, page, shot, pictureKit)

    // ---- Unit 4.1 ---------------------------------------------------------------

    await checkRecent(name, page, shot, kit, context)

    // ---- Unit 4.2 ---------------------------------------------------------------

    await checkPolish3(name, page, shot, kit)
    await checkPolish4(name, page, shot, kit)
    await checkPen(name, page, shot, kit)

    // ---- Unit 4.6 ---------------------------------------------------------------

    await checkScribble(name, page, shot, kit)
    await checkPolish5(name, page, shot, kit)

    // ---- Unit 4.10 --------------------------------------------------------------

    await checkPolish6(name, page, shot, kit)

    // ---- Unit 4.11 --------------------------------------------------------------
    // The pen taps on the bars and the tint block run in the full check. The steps of the round
    // button (P11-13 and up) run with `X_PDF_CHECK_ONLY=visual-issues`, like the diagram steps.

    await checkPenBars(name, page, shot, kit)
    await checkTintBlock(name, page, shot, kit, offlineContext)

    // ---- Unit 4.12 --------------------------------------------------------------

    await checkShapeResize(name, page, shot, kit)
    await checkBuildBadge(name, page, shot, kit, { distDir: DIST_DIR })
    await checkBuildBadgeFake(name, browser, {
      expect,
      base: BASE,
      shotFile: (label) => path.join(LOG_DIR, `editor-${name}-${label}.png`),
      kit,
    })

    // ---- Unit 4.13 --------------------------------------------------------------
    // WHY last: it adds a fake Mac to the hub, and it makes its own contexts.

    await checkListOrder(name, browser, listOrderContext(name))
    await checkListSearch(name, browser, listOrderContext(name))

    // ---- Unit 4.14 --------------------------------------------------------------
    // WHY after the list steps: the part ends with an empty Trash, so the later steps see no figure.

    await checkFigures(name, browser, listOrderContext(name))

    expect(problems.length === 0, `${name}: no page error, console error or console warning`, problems.join(" | "))
  } catch (error) {
    // The first lines of a Playwright error name the call and its selector.
    report("FAIL", `${name}: the steps could not finish`, error instanceof Error ? error.message.split("\n").slice(0, 3).join(" ") : String(error))
  } finally {
    await browser.close()
  }
}

// The helpers that the steps of the other check files use.
const kit = { readPixelsScript: READ_PIXELS, expect, skip: (label, why) => report("SKIP", label, why), drag, dragPage, inkOf, pdfNonWhite, pageIds, thumbIds, strokesOf, pageData, positionLabel, goToNumber, ensureSide, thumbMenu, answerAsk, isShown, toolbarRows, waitPageRendered, mouseDragThumb, rowMenu, touchDragRow, mouseDragRow, tapSlider, logDir: LOG_DIR, hubDataDir: () => dataDir }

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

  // WHY X_PDF_CHECK_BROWSER: a run of one browser only, to repair a step fast.
  const only = process.env.X_PDF_CHECK_BROWSER
  if (only !== "chromium") await checkBrowser("webkit", webkit, {})
  if (only !== "webkit") {
    // WHY a new hub: Chromium must start with an empty library too.
    await stopServer()
    newDataDir()
    server = await startServer()
    await checkBrowser("chromium", chromium, { args: [`--ignore-certificate-errors-spki-list=${certSpkiHash()}`] })
  }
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
