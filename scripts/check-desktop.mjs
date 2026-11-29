#!/usr/bin/env node
// The check of the Mac app (card check "desktop" of unit 1.3).
//
// It builds the editor and the Mac app, then starts two apps with Playwright
// _electron. App A runs the hub on test ports. App B is a second Mac with
// the hub off. Each app has its own temp app data, PDF folder and test
// Trash, so the check never touches the folders or the Trash of the user.
//
// It prints one PASS, FAIL or SKIP line per step. It prints PASS at the end
// only when no step failed. Screenshots and logs go to check-logs/.

import { execFile, execFileSync } from "node:child_process"
import { createHash, X509Certificate } from "node:crypto"
import { appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { promisify } from "node:util"
import { _electron, chromium } from "playwright"
import { checkDesktopItems } from "./check-desktop-items.mjs"
import { checkDesktopPictures } from "./check-desktop-picture.mjs"
import { checkDesktopMarkdown } from "./check-desktop-markdown.mjs"
import { checkDesktopVisualIssues } from "./check-desktop-visual-issues.mjs"
import { checkDesktopDiagrams, prepareDesktopDiagrams } from "./check-desktop-diagrams.mjs"
import { checkDesktopFigures, prepareDesktopFigures } from "./check-desktop-figures.mjs"

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const LOG_DIR = path.join(ROOT, "check-logs")
const DESKTOP_DIR = path.join(ROOT, "packages", "desktop")
const TLS_DIR = path.join(ROOT, ".tls")
// WHY these ports: the server of the user runs on 17028 and 17027. The other
// checks use 17048, 17047, 17058 and 17057.
const HTTPS_PORT = 17078
const HTTP_PORT = 17077
const HUB = `127.0.0.1:${HTTP_PORT}`
const WAIT_MS = 30_000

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

function run(command, args, options = {}) {
  return execFileSync(command, args, { cwd: ROOT, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"], ...options })
}

function portIsFree(port) {
  return new Promise((resolve) => {
    const probe = net.createServer()
    probe.once("error", () => resolve(false))
    probe.listen(port, "0.0.0.0", () => probe.close(() => resolve(true)))
  })
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// Waits until test() gives a true value. Returns the last value.
async function until(test, timeout = WAIT_MS) {
  const deadline = Date.now() + timeout
  let value
  while (Date.now() < deadline) {
    value = await test()
    if (value) return value
    await sleep(250)
  }
  return value
}

const sha256 = (file) => createHash("sha256").update(readFileSync(file)).digest("hex")

// ---- Focus watch -----------------------------------------------------------------

// The check must not take the focus from the user's work (Q-A 12.1). This
// watcher reads the front app with lsappinfo, which needs no permission
// (osascript and System Events can show a permission prompt).
const execFileAsync = promisify(execFile)

async function frontApp() {
  try {
    const asn = (await execFileAsync("lsappinfo", ["front"])).stdout.trim()
    if (!asn) return null
    const info = (await execFileAsync("lsappinfo", ["info", "-only", "name", "-only", "pid", asn])).stdout
    const name = /"LSDisplayName"="([^"]*)"/.exec(info)?.[1] ?? ""
    const pid = Number(/"pid"=(\d+)/.exec(info)?.[1] ?? 0)
    const bundle = (await execFileAsync("lsappinfo", ["info", "-only", "bundlepath", asn]).catch(() => ({ stdout: "" }))).stdout
    const bundlePath = /"LSBundlePath"="([^"]*)"/.exec(bundle)?.[1] ?? ""
    return name || pid ? { name, pid, bundlePath } : null
  } catch {
    return null
  }
}

// WHY: the name "Electron" is also the name of any other Electron app in dev mode, for example an app
// of another repo that the user opens during the check (2026-11-29: x-browser, no hit of x-pdf).
// An app counts as ours when its bundle is in this repo, in the Playwright cache or in a check folder.
// An unknown bundle path counts as ours, so the guard stays strict when lsappinfo gives no path.
function isOurApp(bundlePath) {
  return bundlePath === "" || bundlePath.startsWith(ROOT) || bundlePath.includes("ms-playwright") || bundlePath.includes("x-pdf-check")
}

// WHY the pids: the real x-pdf app of the user has the same name as the
// installed test app, so a name alone is not proof. "Electron" is the name of
// the test app that runs from the repo.
const focus = { samples: 0, names: new Map(), hits: [], pids: new Set(), timer: null, running: false }

function startFocusWatch() {
  focus.running = true
  const tick = async () => {
    if (!focus.running) return
    const app = await frontApp()
    if (app) {
      focus.samples += 1
      focus.names.set(app.name, (focus.names.get(app.name) ?? 0) + 1)
      if (focus.pids.has(app.pid) || (/Electron|Chrome|Chromium/.test(app.name) && isOurApp(app.bundlePath))) focus.hits.push(`${app.name} (pid ${app.pid})`)
    }
    if (focus.running) focus.timer = setTimeout(tick, 150)
  }
  void tick()
}

function stopFocusWatch() {
  focus.running = false
  if (focus.timer) clearTimeout(focus.timer)
}

// ---- Sample PDFs -----------------------------------------------------------------

const require = createRequire(path.join(ROOT, "packages", "editor", "package.json"))
const pdfLib = await import(pathToFileURL(require.resolve("@cantoo/pdf-lib")).href)

// A small PDF with its own text, so each sample has its own SHA-256.
async function makePdf(file, text, pages = 2) {
  const doc = await pdfLib.PDFDocument.create()
  const font = await doc.embedFont(pdfLib.StandardFonts.Helvetica)
  for (let n = 1; n <= pages; n++) {
    const page = doc.addPage([595.28, 841.89])
    page.drawText(`${text} - page ${n}`, { x: 56, y: 770, size: 24, font })
  }
  writeFileSync(file, await doc.save({ useObjectStreams: false }))
  return file
}

// WHY count strokes too: an exact box uses straight segments, not outline curves.
async function readCopy(file) {
  const doc = await pdfLib.PDFDocument.load(readFileSync(file))
  return doc.getPages().map((page) => {
    const contents = page.node.Contents()
    const streams = contents instanceof pdfLib.PDFArray ? contents.asArray().map((_, index) => contents.lookup(index)) : contents ? [contents] : []
    const text = streams.map((stream) => Buffer.from(pdfLib.decodePDFRawStream(stream).decode()).toString("latin1")).join("\n")
    return { rotation: page.getRotation().angle, curves: (text.match(/ c\n/g) ?? []).length, strokes: (text.match(/1 J\n1 j\n/g) ?? []).length }
  })
}

// ---- Folders ---------------------------------------------------------------------

// The tree of a folder: "dir/" for a folder, "path.pdf:<sha 8>" for a PDF,
// "path (other)" for any other file. Hidden files show only with all.
function tree(root, all = false) {
  const out = []
  const walk = (dir, prefix) => {
    for (const name of readdirSync(dir).sort()) {
      if (!all && name.startsWith(".")) continue
      const full = path.join(dir, name)
      const relative = prefix ? `${prefix}/${name}` : name
      const info = statSync(full)
      if (info.isDirectory()) {
        out.push(`${relative}/`)
        walk(full, relative)
      } else if (/\.pdf$/i.test(name)) out.push(`${relative}:${sha256(full).slice(0, 8)}`)
      else out.push(`${relative} (other)`)
    }
  }
  walk(root, "")
  return out
}

const pdfTree = (root) => tree(root).filter((line) => !line.endsWith(" (other)"))

// ---- The apps --------------------------------------------------------------------

function electronPath() {
  const fromDesktop = createRequire(path.join(DESKTOP_DIR, "package.json"))
  try {
    return fromDesktop("electron")
  } catch {
    // WHY: pnpm can skip the download of the Electron binary at install.
    run("pnpm", ["--filter", "@x-pdf/desktop", "exec", "install-electron"])
    return fromDesktop("electron")
  }
}

const isExpectedLog = (text) =>
  /^WebSocket connection to 'ws:\/\/[^']+\/sync\/[^']+' failed/.test(text) ||
  /^Failed to load resource: (the server responded with a status of 404|net::ERR_CONNECTION_REFUSED)/.test(text)

// One Mac: its app data, PDF folder, test Trash and settings.
function makeMac(label, base, settings) {
  const dir = path.join(base, label)
  const mac = {
    label,
    userData: path.join(dir, "app-data"),
    folder: path.join(dir, "PDF folder"),
    trash: path.join(dir, "test Trash"),
    hubData: path.join(dir, "hub data"),
    log: path.join(LOG_DIR, `desktop-${label}-main.log`),
    app: null,
    page: null,
    problems: [],
  }
  for (const folder of [mac.userData, mac.folder, mac.trash, mac.hubData]) mkdirSync(folder, { recursive: true })
  writeFileSync(path.join(mac.userData, "settings.json"), JSON.stringify({ ...settings, folderPath: mac.folder }))
  writeFileSync(mac.log, "")
  return mac
}

async function startMac(mac, executable, args = [DESKTOP_DIR]) {
  const env = {
    ...process.env,
    X_PDF_USER_DATA_DIR: mac.userData,
    X_PDF_DATA_DIR: mac.hubData,
    X_PDF_TLS_DIR: TLS_DIR,
    X_PDF_TEST_TRASH_DIR: mac.trash,
    X_PDF_TEST: "1",
    // WHY: the check must not take the focus from the user's work (Q-A 12.1).
    X_PDF_BACKGROUND: "1",
    X_PDF_HTTPS_PORT: String(HTTPS_PORT),
    X_PDF_HTTP_PORT: String(HTTP_PORT),
    // WHY an empty value: the diagram bridge of the app finds no project, so it never reads
    // a real workspace of the user. Only the diagrams step sets roots (a throwaway folder).
    X_PDF_DIAGRAM_ROOTS: mac.diagramRoots ?? "",
  }
  mac.app = await _electron.launch({ executablePath: executable, args, env, cwd: ROOT, timeout: 60_000 })
  const pid = mac.app.process().pid
  if (pid) focus.pids.add(pid)
  mac.app.process().stdout.on("data", (d) => appendFileSync(mac.log, d))
  mac.app.process().stderr.on("data", (d) => appendFileSync(mac.log, d))
  mac.page = await mac.app.firstWindow()
  mac.page.on("pageerror", (error) => mac.problems.push(`${mac.label} pageerror: ${error.message}`))
  mac.page.on("console", (message) => {
    if (isExpectedLog(message.text())) return
    if (message.type() === "error" || message.type() === "warning") mac.problems.push(`${mac.label} console ${message.type()}: ${message.text()}`)
  })
  await mac.page.waitForSelector("body[data-ready='1']", { timeout: 30_000 })
}

async function stopMac(mac) {
  if (!mac?.app) return
  const app = mac.app
  mac.app = null
  mac.page = null
  // WHY the process first: Playwright cannot give it after the close.
  const child = app.process()
  await Promise.race([app.close(), sleep(10_000)])
  if (child.exitCode === null) child.kill("SIGKILL")
}

// ---- Page helpers ----------------------------------------------------------------

async function rowMenu(page, rowSelector, label) {
  await page.click(`${rowSelector} .row-menu`)
  await page.click(`.menu .menu-item:text-is("${label}")`)
}

async function answerAsk(page, value = null) {
  await page.waitForSelector(".ask-dialog[open]")
  if (value !== null) await page.fill(".ask-dialog[open] .ask-input", value)
  await page.click('.ask-dialog[open] [data-action="ok"]')
  await page.waitForSelector(".ask-dialog", { state: "detached" })
}

// The library as the file list shows it, with every group open:
// "Group/" for a group, "Group/name" for a PDF.
async function library(page) {
  if (await page.locator(".pdf-view").count()) {
    await page.click('[data-action="back"]')
    await page.waitForSelector(".list-bar")
  }
  for (let i = 0; i < 30; i++) {
    const closed = page.locator('.row.group .row-main[aria-expanded="false"]')
    if ((await closed.count()) === 0) break
    await closed.first().click()
  }
  return page.evaluate(() => {
    const out = []
    const stack = []
    for (const row of document.querySelectorAll(".row.group, .row.file")) {
      const depth = Number(row.style.getPropertyValue("--depth") || 0)
      stack.length = depth
      const prefix = stack.length ? `${stack.join("/")}/` : ""
      if (row.classList.contains("group")) {
        out.push(`${prefix}${row.dataset.name}/`)
        stack.push(row.dataset.name)
      } else out.push(`${prefix}${row.dataset.name}`)
    }
    return out.sort()
  })
}

// WHY a check first: a tap on the selected group closes it and selects none.
async function selectGroup(page, name) {
  if ((await page.locator(`.row.group.selected[data-name="${name}"]`).count()) === 0) await page.click(`.row.group[data-name="${name}"] .row-main`)
}

async function trashNames(page) {
  if (!(await page.locator(".row.trashed").count()) && !(await page.locator('[data-action="empty-trash"], .trash .empty').count())) await page.click('[data-action="trash"]')
  return page.evaluate(() => [...document.querySelectorAll(".row.trashed")].map((row) => row.dataset.name).sort())
}

async function closeTrash(page) {
  if (await page.locator('[data-action="empty-trash"], .trash .empty').count()) await page.click('[data-action="trash"]')
}

async function hasEntries(page, wanted) {
  const list = await library(page)
  return wanted.every((item) => list.includes(item)) ? list : false
}

async function lacksEntries(page, unwanted) {
  const list = await library(page)
  return unwanted.every((item) => !list.includes(item)) ? list : false
}

// Opens a PDF by its name. The groups must be open (library()).
async function openPdf(page, name) {
  await library(page)
  await page.click(`.row.file[data-name="${name}"] .row-main`)
  await page.waitForSelector('.page[data-page="1"][data-rendered="1"]', { timeout: 20_000 })
}

const strokeCount = (page) => page.evaluate(() => Number(document.querySelector('.page[data-page="1"]')?.dataset.strokes ?? -1))

async function waitStrokes(page, wanted, timeout = 15_000) {
  await page.waitForFunction((w) => document.querySelector('.page[data-page="1"]')?.dataset.strokes === String(w), wanted, { timeout }).catch(() => undefined)
  return strokeCount(page)
}

// A pen stroke across page 1 at the height y (a fraction of the page).
async function stroke(page, y, pointerId = 2) {
  await page.evaluate(
    async ({ y, pointerId }) => {
      const rect = document.querySelector('.page[data-page="1"]').getBoundingClientRect()
      const fire = (type, f) =>
        document.querySelector(".scroller").dispatchEvent(
          new PointerEvent(type, { bubbles: true, cancelable: true, pointerId, pointerType: "pen", isPrimary: true, clientX: rect.left + rect.width * f, clientY: rect.top + rect.height * y, button: 0, buttons: type === "pointerup" ? 0 : 1, pressure: 0.5 }),
        )
      fire("pointerdown", 0.2)
      for (let i = 1; i <= 12; i++) {
        await new Promise((r) => setTimeout(r, 16))
        fire("pointermove", 0.2 + (0.6 * i) / 12)
      }
      fire("pointerup", 0.8)
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    },
    { y, pointerId },
  )
}

// A pen path on page 1. The points are fractions of the page. The path gets a
// small wobble like a hand (px). `hold` is the quiet time before the pen goes up.
async function penPath(page, points, { hold = 0, pointerId = 21, wobble = 0 } = {}) {
  await page.evaluate(
    async ({ points, hold, pointerId, wobble }) => {
      const rect = document.querySelector('.page[data-page="1"]').getBoundingClientRect()
      const at = ([x, y], i) => [rect.left + rect.width * x + wobble * Math.sin(i * 0.9), rect.top + rect.height * y + wobble * Math.cos(i * 0.7)]
      const fire = (type, [x, y]) =>
        document.querySelector(".scroller").dispatchEvent(
          new PointerEvent(type, { bubbles: true, cancelable: true, pointerId, pointerType: "pen", isPrimary: true, clientX: x, clientY: y, button: 0, buttons: type === "pointerup" ? 0 : 1, pressure: 0.5 }),
        )
      fire("pointerdown", at(points[0], 0))
      for (let i = 1; i < points.length; i++) {
        await new Promise((r) => setTimeout(r, 8))
        fire("pointermove", at(points[i], i))
      }
      if (hold > 0) await new Promise((r) => setTimeout(r, hold))
      fire("pointerup", at(points[points.length - 1], points.length - 1))
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    },
    { points, hold, pointerId, wobble },
  )
}

// Waits until page 1 keeps its size and place for 3 samples in a row. WHY: a
// panel that opens or closes makes the page fit its width again. A path that
// starts before the page settles lands in the wrong place.
async function settledPage(page) {
  const read = () => page.evaluate(() => JSON.stringify(document.querySelector('.page[data-page="1"]').getBoundingClientRect()))
  let last = ""
  let same = 0
  for (let i = 0; i < 40 && same < 3; i++) {
    const now = await read()
    same = now === last ? same + 1 : 0
    last = now
    await sleep(150)
  }
  return same >= 3
}

// The sides of a rectangle (page fractions), drawn in one go. The end is a
// little past the start, the way people draw a box. The last side stops short,
// so a lasso closes the loop with a straight line.
function rectPath(left, top, right, bottom, perSide = 14) {
  const side = (a, b) => Array.from({ length: perSide }, (_, i) => [a[0] + ((b[0] - a[0]) * i) / perSide, a[1] + ((b[1] - a[1]) * i) / perSide])
  return [...side([left, top], [right, top]), ...side([right, top], [right, bottom]), ...side([right, bottom], [left, bottom]), ...side([left, bottom], [left, top + (bottom - top) * 0.05]), [left + 0.004, top + (bottom - top) * 0.02]]
}

async function openSettings(page) {
  await page.click('[data-action="settings"]:visible')
  await page.waitForSelector(".settings-dialog[open]")
}

async function closeSettings(page) {
  await page.click('[data-action="close-settings"]')
  await page.waitForSelector(".settings-dialog[open]", { state: "detached" }).catch(() => undefined)
}

async function settingsText(page, section, line) {
  await page.click(`.settings-tab[data-section="${section}"]`)
  return page.textContent(`.settings-body[data-section="${section}"] [data-line="${line}"] .settings-value, .settings-body[data-section="${section}"] [data-line="${line}"] .sync-status`)
}

const shot = (page, label) => page.screenshot({ path: path.join(LOG_DIR, `desktop-${label}.png`) })

// A drag in the file list with the real mouse, like on the Mac (unit 1.4).
async function mouseDragRow(page, fromSelector, toSelector) {
  const from = await page.locator(fromSelector).boundingBox()
  const x = from.x + Math.min(from.width / 2, 160)
  const y = from.y + from.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 10, y + 10, { steps: 3 })
  const to = await page.locator(toSelector).boundingBox()
  await page.mouse.move(to.x + Math.min(to.width / 2, 160), to.y + to.height / 2, { steps: 12 })
  await page.mouse.up()
  await sleep(500)
}

function certSpkiHash() {
  const der = new X509Certificate(readFileSync(path.join(TLS_DIR, "cert.pem"))).publicKey.export({ type: "spki", format: "der" })
  return createHash("sha256").update(der).digest("base64")
}

// ---- The steps -------------------------------------------------------------------

const base = mkdtempSync(path.join(os.tmpdir(), "x-pdf-check-desktop-"))
let A = null
let B = null
let browser = null
let diagrams = null
const samples = {}

async function main() {
  mkdirSync(LOG_DIR, { recursive: true })
  console.log("--- setup ---")
  run("node", ["--import", "tsx", "packages/hub/src/make-cert.ts", "--ensure"])
  run("pnpm", ["--filter", "@x-pdf/editor", "build"])
  run("pnpm", ["--filter", "@x-pdf/desktop", "build"])
  const electron = electronPath()
  report("PASS", "editor and Mac app build", path.relative(ROOT, electron))
  for (const name of ["inbox", "added", "work", "second", "closed", "clash-a", "clash-b"]) samples[name] = await makePdf(path.join(base, `${name}.pdf`), `x-pdf desktop check ${name}`)
  for (const port of [HTTPS_PORT, HTTP_PORT]) {
    if (!expect(await portIsFree(port), `port ${port} is free`)) throw new Error(`Port ${port} is in use. Stop the other program first.`)
  }

  // The front app before the apps start. The watcher runs to the end.
  const frontBefore = await frontApp()
  startFocusWatch()

  // WHY before the app: the figure folder of A goes into its settings file. It is a temp copy of the real folder.
  const figures = process.env.X_PDF_CHECK_ONLY === "figures" ? prepareDesktopFigures(base) : null
  A = makeMac("A", base, { runHub: true, hubAddress: "my-mac.local", ...(figures ? { figureFolder: figures.root } : {}) })
  B = makeMac("B", base, { runHub: false, hubAddress: HUB })
  // Step 13 needs files that x-pdf must leave alone, from the start.
  writeFileSync(path.join(A.folder, "notes.txt"), "not a PDF")
  writeFileSync(path.join(A.folder, ".hidden-file"), "hidden")
  const keep = { [path.join(A.folder, "notes.txt")]: "not a PDF", [path.join(A.folder, ".hidden-file")]: "hidden" }

  // 1. A starts with the hub on.
  console.log("\n--- app A ---")
  // WHY before the start: the roots of the diagram bridge go into the environment of the app.
  if (process.env.X_PDF_CHECK_ONLY === "diagrams") {
    diagrams = await prepareDesktopDiagrams(base)
    A.diagramRoots = diagrams.root
  }
  await startMac(A, electron)
  const a = A.page
  if (process.env.X_PDF_CHECK_ONLY === "diagrams") {
    await startMac(B, electron)
    await checkDesktopDiagrams(A, B, { expect, until, shot, hub: HUB }, diagrams)
    expect([...A.problems, ...B.problems].length === 0, "DG7 no page or console error", [...A.problems, ...B.problems].join(" | "))
    stopFocusWatch()
    expect(focus.samples > 0 && focus.hits.length === 0, "20 the apps of this check never became the front app", `${focus.samples} samples, taken focus ${focus.hits.length}, ${[...focus.names.keys()].join(", ")}`)
    return
  }
  if (figures) {
    await startMac(B, electron)
    await checkDesktopFigures(A, B, { expect, until, shot, rowMenu, openSettings, closeSettings, settingsText, stroke, strokeCount, waitStrokes, pdfLib, logDir: LOG_DIR }, figures)
    expect([...A.problems, ...B.problems].length === 0, "FIG D17 no page or console error in Mac A and Mac B", [...A.problems, ...B.problems].join(" | "))
    stopFocusWatch()
    expect(focus.samples > 0 && focus.hits.length === 0, "20 the apps of this check never became the front app", `${focus.samples} samples, taken focus ${focus.hits.length}, ${[...focus.names.keys()].join(", ")}`)
    return
  }
  if (process.env.X_PDF_CHECK_ONLY === "markdown") {
    await startMac(B, electron)
    await checkDesktopMarkdown(A, B, { base, logDir: LOG_DIR, library, selectGroup, answerAsk, openPdf, until, expect, shot })
    expect([...A.problems, ...B.problems].length === 0, "MD13 no page or console error", [...A.problems, ...B.problems].join(" | "))
    stopFocusWatch()
    expect(focus.samples > 0 && focus.hits.length === 0, "20 the apps of this check never became the front app", `${focus.samples} samples, taken focus ${focus.hits.length}, ${[...focus.names.keys()].join(", ")}`)
    return
  }
  await openSettings(a)
  const folderPath = await settingsText(a, "folder", "folder-path")
  const folderState = await settingsText(a, "folder", "folder-state")
  await a.click('.settings-tab[data-section="sync"]')
  await a.waitForSelector('.settings-body[data-section="sync"] .sync-status[data-state="synced"]', { timeout: 15_000 }).catch(() => undefined)
  const syncState = await settingsText(a, "sync", "sync-state")
  const hubState = await settingsText(a, "sync", "hub-state")
  await shot(a, "A-settings")
  await closeSettings(a)
  expect(
    (await a.locator('.list-bar [data-action="settings"]').count()) === 1 && folderPath === A.folder && folderState === "Linked" && syncState === "Synced" && hubState === "Running on this Mac",
    "1 app A starts with the hub on. Settings shows Folder and Sync",
    `folder "${folderPath}", link "${folderState}", sync "${syncState}", hub "${hubState}"`,
  )

  // 1b. Unit 4.11: the round button "Report a visual issue" works under the policy of the app.
  await checkDesktopVisualIssues(A, { expect, shot })

  // 1c. Unit 4.12 part B (Q-A 2:14.3): the Mac app shows the build commit at the right end of the top bar.
  // It never shows "update ready", because the Mac app has no service worker. It gets a new build with each install.
  const badge1c = await a.evaluate(() => {
    const bar = document.querySelector(".list-bar")
    const badge = bar?.querySelector(".build-badge")
    if (!bar || !badge) return null
    const box = badge.getBoundingClientRect()
    const barBox = bar.getBoundingClientRect()
    return { text: badge.textContent, update: badge.dataset.update ?? null, shown: badge.offsetParent !== null, last: badge.parentElement?.lastElementChild === badge, gap: barBox.right - box.right }
  })
  const head1c = execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: ROOT, encoding: "utf-8" }).trim()
  expect(
    Boolean(badge1c) && badge1c.shown && badge1c.last && badge1c.update === null && badge1c.text.startsWith(head1c) && badge1c.gap <= 40,
    "1c the Mac app shows the build commit at the right end of the list bar, with no update mark",
    JSON.stringify(badge1c),
  )

  // 2. A PDF copied into a subfolder shows in A, and the hub gets its bytes.
  mkdirSync(path.join(A.folder, "Inbox"))
  copyFileSync(samples.inbox, path.join(A.folder, "Inbox", "Report.pdf"))
  const list2 = await until(() => hasEntries(a, ["Inbox/", "Inbox/Report"]))
  const hubBytes = path.join(A.hubData, "files", `${sha256(samples.inbox)}.pdf`)
  const onHub = await until(() => existsSync(hubBytes))
  expect(Boolean(list2) && onHub, "2 a PDF copied into a subfolder shows in A, and the hub has its bytes", `${JSON.stringify(list2)}, hub bytes ${onHub}`)

  // 3. Add PDF in A puts the file into the folder of the selected group.
  await selectGroup(a, "Inbox")
  await a.setInputFiles("input.file-input", samples.added)
  const added = path.join(A.folder, "Inbox", "added.pdf")
  const file3 = await until(() => existsSync(added) && sha256(added) === sha256(samples.added))
  expect(file3, "3 Add PDF in A writes the file into the folder of the selected group", path.relative(A.folder, added))

  // 4. Groups make folders. Rename and move of a PDF rename and move the file.
  await a.click('[data-action="new-group"]')
  await answerAsk(a, "Work")
  await a.waitForSelector('.row.group[data-name="Work"]')
  await rowMenu(a, '.row.group[data-name="Work"]', "New subgroup")
  await answerAsk(a, "2026")
  const dirs4 = await until(() => existsSync(path.join(A.folder, "Work", "2026")))
  await library(a)
  await rowMenu(a, '.row.file[data-name="added"]', "Rename")
  await answerAsk(a, "Added renamed")
  await library(a)
  await rowMenu(a, '.row.file[data-name="Added renamed"]', "Move to group")
  await a.click('.menu .menu-item:text-is("Work/2026")')
  const moved4 = path.join(A.folder, "Work", "2026", "Added renamed.pdf")
  const file4 = await until(() => existsSync(moved4) && !existsSync(added) && !existsSync(path.join(A.folder, "Inbox", "Added renamed.pdf")))
  expect(Boolean(dirs4 && file4), "4 a group and a nested group make folders. Rename and move of a PDF rename and move its file", JSON.stringify(pdfTree(A.folder)))

  // 5. Rename and move a file in the folder. The entry follows and keeps its ink.
  await openPdf(a, "Report")
  await stroke(a, 0.3)
  const before5 = await waitStrokes(a, 1)
  await library(a)
  renameSync(path.join(A.folder, "Inbox", "Report.pdf"), path.join(A.folder, "Work", "Report 2026.pdf"))
  const list5 = await until(() => hasEntries(a, ["Work/Report 2026"]).then((list) => (list && !list.includes("Inbox/Report") ? list : false)))
  let ink5 = -1
  if (list5) {
    await openPdf(a, "Report 2026")
    ink5 = await waitStrokes(a, 1)
    await library(a)
  }
  expect(Boolean(list5) && before5 === 1 && ink5 === 1, "5 a rename and a move in Finder rename and move the entry, and its ink stays", `strokes before ${before5}, after ${ink5}`)

  // 6. A file deleted in the folder goes to the x-pdf Trash. Restore writes it again.
  const work6 = path.join(A.folder, "Work", "Report 2026.pdf")
  const sha6 = sha256(work6)
  unlinkSync(work6)
  const trash6 = await until(async () => ((await trashNames(a)).includes("Report 2026") ? true : false))
  let back6 = false
  if (trash6) {
    await a.click('.row.trashed[data-name="Report 2026"] [data-action="restore"]')
    back6 = await until(() => existsSync(work6) && sha256(work6) === sha6)
  }
  await closeTrash(a)
  expect(trash6 && back6, "6 a file deleted in Finder goes to the x-pdf Trash, and Restore writes it again with the same SHA-256", `trash ${trash6}, restored ${back6}`)

  // 7. Trash in A moves the file to the (test) Trash of macOS.
  await library(a)
  await rowMenu(a, '.row.file[data-name="Added renamed"]', "Delete")
  const trash7 = await until(() => !existsSync(moved4) && readdirSync(A.trash).some((name) => name.endsWith("Added renamed.pdf")))
  expect(trash7, "7 Trash in A moves the file to the macOS Trash (a test folder in this check)", JSON.stringify(readdirSync(A.trash)))
  await shot(a, "A-file-list")

  // 8. B is a second Mac with the hub off.
  console.log("\n--- app B ---")
  await startMac(B, electron)
  const b = B.page
  const same8 = await until(() => JSON.stringify(pdfTree(B.folder)) === JSON.stringify(pdfTree(A.folder)))
  expect(same8, "8a B's folder gets the same tree and files as A's folder", `A ${JSON.stringify(pdfTree(A.folder))}, B ${JSON.stringify(pdfTree(B.folder))}`)
  renameSync(path.join(B.folder, "Inbox"), path.join(B.folder, "Inbox old"))
  const dir8 = await until(() => existsSync(path.join(A.folder, "Inbox old")) && !existsSync(path.join(A.folder, "Inbox")))
  renameSync(path.join(B.folder, "Work", "Report 2026.pdf"), path.join(B.folder, "Work", "Report B.pdf"))
  const file8 = await until(() => existsSync(path.join(A.folder, "Work", "Report B.pdf")) && !existsSync(path.join(A.folder, "Work", "Report 2026.pdf")))
  expect(dir8 && file8, "8b a folder rename and a file rename in B's folder rename them in A's folder", JSON.stringify(pdfTree(A.folder)))
  await openPdf(a, "Report B")
  await openPdf(b, "Report B")
  await stroke(a, 0.5, 3)
  const b8 = await waitStrokes(b, 2)
  expect(b8 === 2, "8c a stroke drawn in A shows in B", `strokes on B ${b8}`)
  await library(b)
  await shot(b, "B-file-list")

  // 9. The iPad path: a browser on the HTTPS port of A's hub.
  browser = await chromium.launch({ args: [`--ignore-certificate-errors-spki-list=${certSpkiHash()}`] })
  const pad = await (await browser.newContext({ ignoreHTTPSErrors: true })).newPage()
  await pad.goto(`https://localhost:${HTTPS_PORT}/`)
  await pad.waitForSelector("body[data-ready='1']", { timeout: 20_000 })
  const padList = await until(async () => {
    const list = await library(pad)
    return JSON.stringify(list) === JSON.stringify(await library(b)) ? list : false
  })
  let pad9 = -1
  if (padList) {
    await openPdf(pad, "Report B")
    pad9 = await waitStrokes(pad, 2)
  }
  expect(Boolean(padList) && pad9 === 2, "9 a browser on the HTTPS port of A's hub shows the same library and the strokes of A", `${JSON.stringify(padList)}, strokes ${pad9}`)
  await browser.close()
  browser = null

  // 10 and 11. Quit A. Change A's folder while it is closed, and make a name
  // clash: B (offline, because A runs the hub) and A each add "Clash".
  console.log("\n--- A closed ---")
  await library(a)
  await stopMac(A)
  unlinkSync(path.join(A.folder, "Work", "Report B.pdf"))
  copyFileSync(samples.closed, path.join(A.folder, "Work", "New while closed.pdf"))
  copyFileSync(samples["clash-b"], path.join(B.folder, "Clash.pdf"))
  const offlineB = await until(async () => (await library(b)).includes("Clash"))
  await sleep(1500)
  copyFileSync(samples["clash-a"], path.join(A.folder, "Clash.pdf"))
  await startMac(A, electron)
  const a2 = A.page
  const list10 = await until(() => hasEntries(a2, ["Work/New while closed"]))
  const trash10 = await trashNames(a2)
  await closeTrash(a2)
  expect(Boolean(list10) && trash10.includes("Report B"), "10 a file deleted while A was closed goes to Trash, and a file added shows in the list", `trash ${JSON.stringify(trash10)}`)
  const clashA = sha256(samples["clash-a"]).slice(0, 8)
  const clashB = sha256(samples["clash-b"]).slice(0, 8)
  const clashOf = (root) => pdfTree(root).filter((line) => line.startsWith("Clash"))
  const clash11 = await until(() => {
    const inA = clashOf(A.folder)
    return inA.length === 2 && JSON.stringify(inA) === JSON.stringify(clashOf(B.folder)) ? inA : false
  })
  await sleep(4000)
  const stable11 = JSON.stringify(clashOf(A.folder)) === JSON.stringify(clash11) && JSON.stringify(clashOf(B.folder)) === JSON.stringify(clash11)
  const names11 = await library(a2)
  expect(
    offlineB && Boolean(clash11) && stable11 && clash11.join(" ").includes(clashA) && clash11.join(" ").includes(clashB) && names11.includes("Clash") && names11.includes("Clash 2"),
    "11 a name clash after an offline add gives one file per entry, and the names stay stable",
    `A ${JSON.stringify(clashOf(A.folder))}, B ${JSON.stringify(clashOf(B.folder))}`,
  )

  // 12. A missing folder: nothing goes to Trash, and Settings shows the error.
  const trashBefore = (await trashNames(a2)).length
  await closeTrash(a2)
  const testTrashBefore = readdirSync(A.trash).length
  const missing = path.join(base, "missing drive", "x-pdf")
  await a2.evaluate((folderPath) => window.xPdfHost.setSettings({ folderPath }), missing)
  await openSettings(a2)
  const error12 = await until(async () => {
    const text = await settingsText(a2, "folder", "folder-state")
    return text?.includes("missing") ? text : false
  })
  await closeSettings(a2)
  await sleep(2000)
  const trashAfter = (await trashNames(a2)).length
  await closeTrash(a2)
  await a2.evaluate((folderPath) => window.xPdfHost.setSettings({ folderPath }), A.folder)
  await sleep(3000)
  const trashBack = (await trashNames(a2)).length
  await closeTrash(a2)
  expect(
    Boolean(error12) && trashAfter === trashBefore && trashBack === trashBefore && readdirSync(A.trash).length === testTrashBefore && !existsSync(missing),
    "12 a missing PDF folder moves nothing to Trash, and Settings, Folder shows the error",
    `${error12}, trash ${trashBefore} -> ${trashAfter} -> ${trashBack}`,
  )

  // 13. The non-PDF file and the hidden file stay as they were.
  const kept = Object.entries(keep).every(([file, text]) => existsSync(file) && readFileSync(file, "utf8") === text)
  expect(kept, "13 a non-PDF file and a hidden file in the folder stay untouched", Object.keys(keep).map((file) => path.basename(file)).join(", "))

  // 14. Show in Finder on a right-click.
  await library(a2)
  await a2.click('.row.file[data-name="New while closed"]', { button: "right" })
  await a2.click('.menu .menu-item:text-is("Show in Finder")')
  const shown = await until(() => A.app.evaluate(() => globalThis.xPdfShown ?? []).then((list) => (list.length > 0 ? list : false)), 5000)
  expect(Array.isArray(shown) && shown.at(-1) === path.join(A.folder, "Work", "New while closed.pdf"), "14 Show in Finder gets the path of the PDF file", JSON.stringify(shown))

  // 17. Unit 1.4: a drag to move with the mouse moves the file and the folder
  // on the disk, and nothing gets lost.
  await library(a2)
  const file17 = path.join(A.folder, "Work", "2026", "New while closed.pdf")
  const sha17 = sha256(path.join(A.folder, "Work", "New while closed.pdf"))
  await mouseDragRow(a2, '.row.file[data-name="New while closed"]', '.row.group[data-name="2026"]')
  const moved17 = await until(() => existsSync(file17) && sha256(file17) === sha17 && !existsSync(path.join(A.folder, "Work", "New while closed.pdf")))
  await library(a2)
  await mouseDragRow(a2, '.row.group[data-name="2026"]', ".top-target")
  const top17 = path.join(A.folder, "2026", "New while closed.pdf")
  const group17 = await until(() => existsSync(top17) && sha256(top17) === sha17 && !existsSync(path.join(A.folder, "Work", "2026")))
  const list17 = await until(() => hasEntries(a2, ["2026/", "2026/New while closed"]))
  expect(moved17 && group17 && Boolean(list17), "17 a mouse drag moves a PDF into a group and a group to the top level, and the files move on the disk", JSON.stringify(pdfTree(A.folder)))

  // 18. Unit 1.4: Settings shows Display, Folder, Sync, Storage and About.
  await openSettings(a2)
  const tabs18 = await a2.$$eval(".settings-tab", (nodes) => nodes.map((n) => n.dataset.section).join(","))
  const loaded = async (section, line) => {
    // WHY: another tab click restarts the storage request. Poll the value without clicking again.
    await a2.click(`.settings-tab[data-section="${section}"]`)
    const text = await until(async () => {
      const value = await a2.textContent(`.settings-body[data-section="${section}"] [data-line="${line}"] .settings-value, .settings-body[data-section="${section}"] [data-line="${line}"] .sync-status`)
      return value && value !== "..." ? value : false
    }, 15000)
    return text || ""
  }
  const ipad18 = await loaded("sync", "ipad-address")
  const kept18 = await loaded("storage", "storage-kept")
  const version18 = await loaded("about", "about-version")
  const build18 = await loaded("about", "about-build")
  await shot(a2, "A-settings-about")
  await closeSettings(a2)
  expect(
    tabs18 === "display,toolbar,folder,sync,storage,issues,about" && new RegExp(`^https://.+\\.local:${HTTPS_PORT}$`).test(ipad18) && kept18 !== "" && version18 === "0.1.0" && build18.startsWith("None."),
    "18 Settings shows Folder, the iPad address in Sync, Storage and About",
    `tabs ${tabs18}, iPad address "${ipad18}", kept "${kept18}", version ${version18}, build "${build18}"`,
  )

  // 19. Unit 1.5: page actions change the page list in the ink document only.
  // The PDF files in the folders of A and B keep their bytes, and no new file shows.
  const file19 = path.join(A.folder, "2026", "New while closed.pdf")
  const sha19 = sha256(file19)
  const treeA19 = JSON.stringify(tree(A.folder, true))
  const treeB19 = JSON.stringify(tree(B.folder, true))
  await openPdf(a2, "New while closed")
  const pageMenu = async (id, item) => {
    const open = await a2.evaluate(() => (document.querySelector(".side-panel")?.getClientRects().length ?? 0) > 0)
    if (!open) await a2.click('[data-action="side-panel"]')
    await a2.click('.tab-button[data-tab="pages"]')
    await a2.click(`.pages-tab .thumb-item[data-page-id="${id}"] [data-action="page-menu"]`)
    // Unit 1.6: Add page and Rotate are folds of the page menu.
    const fold = { "add-blank": "add-page", "add-grid": "add-page", join: "add-page", "rotate-right": "rotate" }[item]
    if (fold) await a2.click(`.menu [data-item="${fold}"]`)
    await a2.click(`.menu [data-item="${item}"]`)
  }
  const idsOf = () => a2.$$eval(".content .page", (nodes) => nodes.sort((x, y) => Number(x.dataset.page) - Number(y.dataset.page)).map((n) => n.dataset.pageId))
  await pageMenu("p1", "add-blank")
  await until(async () => (await idsOf()).length === 3, 5000)
  const blank19 = (await idsOf()).find((id) => id !== "p1" && id !== "p2")
  await pageMenu("p2", "add-grid")
  await pageMenu("p1", "rotate-right")
  await pageMenu("p2", "bookmark")
  await pageMenu("p1", "join")
  await a2.waitForSelector(".join-dialog[open]")
  await a2.click(".join-dialog .join-item:not([disabled])")
  await until(async () => (await idsOf()).length === 6, 5000)
  await pageMenu(blank19, "delete")
  await answerAsk(a2)
  await until(async () => (await idsOf()).length === 5, 5000)
  const shown19 = await a2.evaluate(() => ({
    pages: document.querySelectorAll(".content .page").length,
    rotation: document.querySelector('.page[data-page-id="p1"]')?.dataset.rotation,
    bookmarked: document.querySelector('.page[data-page-id="p2"]')?.dataset.bookmarked,
  }))
  await shot(a2, "A-page-tools")
  await sleep(2500)
  const same19 = sha256(file19) === sha19 && JSON.stringify(tree(A.folder, true)) === treeA19 && JSON.stringify(tree(B.folder, true)) === treeB19
  expect(
    same19 && shown19.pages === 5 && shown19.rotation === "90" && shown19.bookmarked === "true",
    "19 after page actions the PDF file in the folders of A and B keeps its SHA-256, and no new file shows",
    `file ${sha256(file19).slice(0, 8)} (was ${sha19.slice(0, 8)}), pages ${shown19.pages}, rotation ${shown19.rotation}, bookmark ${shown19.bookmarked}, folders unchanged ${same19}`,
  )
  await library(a2)

  // 21. Unit 2.1: Export in the Mac app writes "name (ink).pdf" next to the
  // original, replaces an older copy, and calls Show in Finder. The original
  // file keeps its SHA-256. The copy never comes back as a new PDF.
  const original21 = file19
  const copy21 = path.join(A.folder, "2026", "New while closed (ink).pdf")
  const listBefore21 = await library(a2)
  await openPdf(a2, "New while closed")
  await stroke(a2, 0.3, 9)
  await waitStrokes(a2, 1)
  const pages21 = await a2.evaluate(() => ({ count: document.querySelectorAll(".content .page").length, turn: document.querySelector('.page[data-page-id="p1"]')?.dataset.rotation }))
  await a2.click('[data-action="tool-panel"]')
  await a2.click('[data-action="export"]')
  const note21 = await until(async () => {
    const text = (await a2.textContent(".export-note")) ?? ""
    return text.startsWith("Saved ") ? text : false
  }, 20_000)
  const made21 = await until(() => existsSync(copy21), 5000)
  const read21 = made21 ? await readCopy(copy21) : []
  await shot(a2, "A-export")
  await a2.click('[data-action="tool-panel"]')
  unlinkSync(copy21)
  await library(a2)
  await rowMenu(a2, '.row.file[data-name="New while closed"]', "Export")
  const again21 = await until(() => existsSync(copy21), 20_000)
  const shown21 = await A.app.evaluate(() => globalThis.xPdfShown ?? [])
  expect(
    Boolean(note21) && made21 && again21 && shown21.at(-1) === copy21 && shown21.filter((item) => item === copy21).length === 2,
    "21a Export in the tool panel and in the row menu writes \"name (ink).pdf\" next to the original and shows it in Finder",
    `note "${note21}", copy ${path.relative(A.folder, copy21)}, Show in Finder calls ${JSON.stringify(shown21.map((item) => path.relative(A.folder, item)))}`,
  )
  expect(
    read21.length === pages21.count && read21[0]?.rotation === Number(pages21.turn) && read21.reduce((sum, page) => sum + page.curves, 0) > 0,
    "21b the copy has the page count and the turn of the page list, and the ink as path data",
    `pages ${pages21.count}, first page turn ${pages21.turn}, copy ${JSON.stringify(read21)}`,
  )
  const names21 = await library(a2)
  await sleep(3000)
  const tree21 = tree(A.folder).filter((line) => line.includes("(ink)"))
  expect(
    sha256(original21) === sha19 && !names21.some((name) => name.includes("(ink)")) && tree21.length === 1 && !existsSync(path.join(B.folder, "2026", "New while closed (ink).pdf")) && JSON.stringify(names21) === JSON.stringify(listBefore21),
    "21c the original keeps its SHA-256, and the copy is no new PDF in A, and it does not reach B",
    `original ${sha256(original21).slice(0, 8)} (was ${sha19.slice(0, 8)}), copies ${JSON.stringify(tree21)}, library ${JSON.stringify(names21.filter((name) => name.includes("(ink)")))}`,
  )

  // 22. The same after a restart of A: the folder link skips the copy, moves
  // nothing, and the copy keeps its bytes.
  const copySha22 = sha256(copy21)
  await stopMac(A)
  await startMac(A, electron)
  const a3 = A.page
  await sleep(4000)
  const names22 = await library(a3)
  const trash22 = await trashNames(a3)
  await closeTrash(a3)
  expect(
    existsSync(copy21) && sha256(copy21) === copySha22 && !names22.some((name) => name.includes("(ink)")) && !trash22.some((name) => name.includes("(ink)")) && names22.includes("2026/New while closed"),
    "22 after a restart of A the folder link skips the copy: no new PDF, nothing in the Trash, same bytes",
    `copy ${existsSync(copy21) ? sha256(copy21).slice(0, 8) : "missing"} (was ${copySha22.slice(0, 8)}), library ${JSON.stringify(names22.filter((name) => name.includes("(ink)")))}, trash ${JSON.stringify(trash22)}`,
  )

  // 23. Keep ink copies (Settings, Folder): off by default. On: the copies of
  // the PDFs with changes are written at once, a stroke from B and a stroke
  // while the PDF is open make A rewrite its copy within a few seconds. Off:
  // no rewrite.
  const settingsFile = path.join(A.userData, "settings.json")
  const keepSetting = () => JSON.parse(readFileSync(settingsFile, "utf8")).keepInkCopies
  const checkbox = '.settings-body[data-section="folder"] [data-setting="keepInkCopies"]'
  await openSettings(a3)
  await a3.click('.settings-tab[data-section="folder"]')
  const off23 = (await a3.isChecked(checkbox)) === false && keepSetting() !== true
  unlinkSync(copy21)
  await a3.check(checkbox)
  const swept23 = await until(() => existsSync(copy21), 25_000)
  const on23 = await until(() => keepSetting() === true, 5000)
  await shot(a3, "A-keep-ink-copies")
  await closeSettings(a3)
  await sleep(3000)
  const extra23 = tree(A.folder).filter((line) => line.includes("(ink)"))
  expect(off23 && Boolean(swept23) && Boolean(on23) && extra23.length === 1, "23a Keep ink copies is off by default, and turning it on writes the copy of the PDF with changes and no other copy", `off first ${off23}, copy written ${Boolean(swept23)}, setting saved ${Boolean(on23)}, copies ${JSON.stringify(extra23)}`)
  const curves = async () => (existsSync(copy21) ? (await readCopy(copy21)).reduce((sum, page) => sum + page.curves, 0) : -1)
  const base23 = await curves()
  await library(b)
  await openPdf(b, "New while closed")
  const t23 = Date.now()
  await stroke(b, 0.6, 11)
  const strokes23 = await waitStrokes(b, 2)
  const grew23 = await until(async () => (await curves()) > base23, 30_000)
  const seconds23 = Math.round((Date.now() - t23) / 100) / 10
  expect(strokes23 === 2 && Boolean(grew23), "23b a stroke from B makes A rewrite the copy of the PDF that is not open on A", `curves ${base23} -> ${await curves()}, ${seconds23} s after the stroke`)
  const base23b = await curves()
  await openPdf(a3, "New while closed")
  const t23b = Date.now()
  await stroke(b, 0.7, 12)
  await waitStrokes(b, 3)
  const grew23b = await until(async () => (await curves()) > base23b, 30_000)
  const seconds23b = Math.round((Date.now() - t23b) / 100) / 10
  expect(Boolean(grew23b), "23c a stroke from B makes A rewrite the copy of the PDF that is open on A", `curves ${base23b} -> ${await curves()}, ${seconds23b} s after the stroke`)
  await library(a3)
  await openSettings(a3)
  await a3.click('.settings-tab[data-section="folder"]')
  await a3.uncheck(checkbox)
  const off23b = await until(() => keepSetting() === false, 5000)
  await closeSettings(a3)
  unlinkSync(copy21)
  await stroke(b, 0.8, 13)
  await waitStrokes(b, 4)
  await sleep(12_000)
  expect(Boolean(off23b) && !existsSync(copy21), "23d with Keep ink copies off a stroke of B writes no copy", `setting off ${Boolean(off23b)}, copy ${existsSync(copy21) ? "written" : "absent"}`)
  expect(
    sha256(original21) === sha19 && sha256(path.join(B.folder, "2026", "New while closed.pdf")) === sha19,
    "23e the original PDF keeps its SHA-256 in the folders of A and B",
    `A ${sha256(original21).slice(0, 8)}, B ${sha256(path.join(B.folder, "2026", "New while closed.pdf")).slice(0, 8)}, was ${sha19.slice(0, 8)}`,
  )
  await library(b)

  // 24. Unit 1.6: the theme. The page sends the area color of its theme. The app
  // saves it in the app data, so the next start has a window with no white flash.
  // The strict CSP stays: a console error would fail the last step.
  const colorFile = path.join(A.userData, "window-color.json")
  const savedColor = () => (existsSync(colorFile) ? JSON.parse(readFileSync(colorFile, "utf8")).color : null)
  await openSettings(a3)
  await a3.click('.settings-tab[data-section="display"]')
  await a3.selectOption('[data-setting="theme"]', "nord")
  const nord24 = await until(() => savedColor() === "#242933", 5000)
  const themed24 = await a3.evaluate(() => document.documentElement.dataset.theme)
  const bar24 = await a3.evaluate(() => getComputedStyle(document.querySelector(".list-bar")).backgroundColor)
  await shot(a3, "A-theme-nord")
  await a3.selectOption('[data-setting="theme"]', "light")
  const light24 = await until(() => savedColor() === "#e9e9ee", 5000)
  await closeSettings(a3)
  expect(Boolean(nord24) && Boolean(light24) && themed24 === "nord" && bar24 === "rgb(59, 66, 82)", "24 the theme choice colors the app, and the app saves the area color for the window of the next start", `nord saved ${Boolean(nord24)}, data-theme ${themed24}, list bar ${bar24}, light saved ${Boolean(light24)}`)

  // 25. Unit 2.2: a box shape (hold the pen) goes into the Export, and the lasso
  // Screenshot hands a picture to the Mac. WHY the main process: the page cannot
  // read the clipboard of the Mac. In test mode the app records the size of the
  // picture and leaves the real clipboard of the user alone.
  await library(a3)
  await openPdf(a3, "New while closed")
  // WHY the scroll: the view opens where the last visit ended, and the first
  // page can lie above the part that shows. The menu of the lasso must show.
  await a3.evaluate(() => document.querySelector(".scroller").scrollTo(0, 0))
  await sleep(400)
  const roundPaths = async () => (existsSync(copy21) ? (await readCopy(copy21)).reduce((sum, page) => sum + page.strokes, 0) : -1)
  // WHY round paths: shapes have no smoothing, so a box adds no curve operators.
  const exportCopy = async (than) => {
    await a3.click('[data-action="tool-panel"]')
    await a3.click('[data-action="export"]')
    const made = await until(async () => (await roundPaths()) > than, 20_000)
    await a3.click('[data-action="tool-panel"]')
    return Boolean(made)
  }
  if (existsSync(copy21)) unlinkSync(copy21)
  const exported25 = await exportCopy(0)
  const paths0 = await roundPaths()
  // WHY these places: the pen strokes of the steps before lie at 0.3, 0.6, 0.7 and
  // 0.8 of the page height. The box sits between the first two, and the loop
  // around it touches none of them.
  await settledPage(a3)
  await penPath(a3, rectPath(0.3, 0.38, 0.7, 0.53), { hold: 700, wobble: 1.4, pointerId: 25 })
  const shaped25 = await until(() => a3.evaluate(() => document.querySelector('.page[data-page="1"]').dataset.shapes === "box"), 5000)
  await a3.click('[data-tool="lasso"]')
  await settledPage(a3)
  await penPath(a3, rectPath(0.26, 0.34, 0.74, 0.57, 8), { pointerId: 26 })
  const selected25 = await until(() => a3.evaluate(() => document.querySelector(".lasso-box")?.dataset.count === "1"), 5000)
  await shot(a3, "A-lasso")
  const copiedBefore25 = (await A.app.evaluate(() => globalThis.xPdfCopied ?? [])).length
  if (selected25) await a3.click('[data-action="lasso-screenshot"]')
  const copied25 = await until(async () => {
    const list = await A.app.evaluate(() => globalThis.xPdfCopied ?? [])
    return list.length > copiedBefore25 ? list.at(-1) : false
  }, 15_000)
  const note25 = await until(() => a3.evaluate(() => (document.getElementById("message")?.hidden === false ? document.getElementById("message").textContent : "")), 5000)
  await a3.keyboard.press("Escape")
  await a3.click('[data-tool="pen"]')
  expect(
    Boolean(shaped25) && Boolean(selected25) && Boolean(copied25) && copied25.width >= 400 && copied25.height >= 100 && note25 === "Picture copied",
    "25a in the Mac app a held box becomes a shape, and the lasso Screenshot hands a picture to the Mac",
    `box shape ${Boolean(shaped25)}, lasso count ${selected25 ? 1 : 0}, picture ${copied25 ? `${copied25.width}x${copied25.height}` : "none"}, message "${note25}"`,
  )
  const grew25 = exported25 ? await exportCopy(paths0) : false
  expect(exported25 && Boolean(grew25) && sha256(original21) === sha19, "25b Export writes the box shape into the copy, and the original keeps its SHA-256", `round paths ${paths0} -> ${await roundPaths()}, original ${sha256(original21).slice(0, 8)} (was ${sha19.slice(0, 8)})`)
  if (existsSync(copy21)) unlinkSync(copy21)
  await library(a3)

  // 16. The folder tree of A, and the problems of the pages.
  await checkDesktopItems(A, a3, shot, { makePdf, library, openPdf, until, expect, sha256, openSettings, closeSettings, pdfLib })
  await checkDesktopPictures(A, a3, shot, { makePdf, library, openPdf, until, expect, sha256, openSettings, closeSettings, pdfLib, logDir: LOG_DIR })
  await checkDesktopMarkdown(A, B, { base, logDir: LOG_DIR, library, selectGroup, answerAsk, openPdf, until, expect, shot })
  // Unit 4.8: A restarts with the roots of a throwaway project folder, so its bridge has diagrams to link.
  console.log("\n--- diagrams ---")
  diagrams = await prepareDesktopDiagrams(base)
  A.diagramRoots = diagrams.root
  await stopMac(A)
  await startMac(A, electron)
  await library(A.page)
  await library(B.page)
  await checkDesktopDiagrams(A, B, { expect, until, shot, hub: HUB }, diagrams)
  const listing = tree(A.folder, true)
  writeFileSync(path.join(LOG_DIR, "desktop-A-folder-tree.txt"), `${listing.join("\n")}\n`)
  report("PASS", "16 screenshots and the folder tree", `${path.join(LOG_DIR, "desktop-A-file-list.png")}, desktop-A-settings.png, desktop-A-settings-about.png, desktop-B-file-list.png, desktop-A-folder-tree.txt`)
  const problems = [...A.problems, ...B.problems]
  expect(problems.length === 0, "no page error, console error or console warning in A and B", problems.join(" | "))
  await stopMac(B)
  await stopMac(A)

  // 15. install-macs --dest builds the app, and the installed app opens.
  console.log("\n--- install-macs --dest ---")
  const dest = path.join(base, "Applications")
  mkdirSync(dest)
  let installed = ""
  try {
    const output = run("node", ["scripts/install-macs.mjs", "--host", "this", "--dest", dest], { timeout: 900_000 })
    writeFileSync(path.join(LOG_DIR, "desktop-install-macs.log"), output)
    installed = path.join(dest, "x-pdf.app", "Contents", "MacOS", "x-pdf")
    expect(existsSync(installed) && /PASS/.test(output) && !/FAIL/.test(output), "15a install-macs --dest builds and installs x-pdf.app", path.join(dest, "x-pdf.app"))
  } catch (error) {
    writeFileSync(path.join(LOG_DIR, "desktop-install-macs.log"), `${error.stdout ?? ""}\n${error.stderr ?? ""}`)
    report("FAIL", "15a install-macs --dest builds and installs x-pdf.app", "see check-logs/desktop-install-macs.log")
  }
  if (existsSync(installed)) {
    const C = makeMac("installed", base, { runHub: false, hubAddress: HUB })
    try {
      await startMac(C, installed, [])
      const title = await C.page.title()
      expect(title === "x-pdf", "15b the installed app opens its window", `title "${title}"`)
    } finally {
      await stopMac(C)
    }
  }

  // 20. Unit 2.1 part A: no app of this check became the front app (Q-A 12.1).
  stopFocusWatch()
  const seen20 = [...focus.names].map(([name, count]) => `${name} x${count}`).join(", ")
  expect(
    focus.samples >= 20 && focus.hits.length === 0,
    "20 the apps of this check never became the front app",
    `front before: ${frontBefore ? `${frontBefore.name} (pid ${frontBefore.pid})` : "unknown"}, ${focus.samples} samples: ${seen20}, taken focus ${focus.hits.length}${focus.hits.length ? ` (${[...new Set(focus.hits)].join(", ")})` : ""}`,
  )
}

try {
  await main()
} catch (error) {
  report("FAIL", "the check could not finish", error instanceof Error ? error.message.split("\n")[0] : String(error))
  console.error(error)
  writeFileSync(path.join(LOG_DIR, "desktop-error.log"), error instanceof Error ? (error.stack ?? error.message) : String(error))
} finally {
  stopFocusWatch()
  if (browser) await browser.close().catch(() => undefined)
  await stopMac(B).catch(() => undefined)
  await stopMac(A).catch(() => undefined)
  await diagrams?.stop().catch(() => undefined)
  rmSync(base, { recursive: true, force: true })
}

console.log("")
if (skips.length > 0) console.log(`${skips.length} step(s) skipped: ${skips.join("; ")}`)
if (failures.length > 0) {
  console.log(`FAIL: ${failures.length} step(s) failed: ${failures.join("; ")}`)
  process.exit(1)
}
console.log("PASS")
