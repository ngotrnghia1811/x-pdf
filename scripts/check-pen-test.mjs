#!/usr/bin/env node
// The browser check of the pen test (card check "browser").
//
// It makes sure that the certificate exists, builds the page, starts the real
// server on 17028 and 17027 in a child process, and opens the page in WebKit
// (the engine of Safari) and in Chromium. It sends synthetic pen and touch
// events, and makes sure that:
// - the PDF page is not blank,
// - ink pixels appear,
// - "Send log now" writes a log file,
// - `pnpm pen-test:report` prints a summary of that log.
// Then it removes the log files that it made and stops the server.
// It prints PASS only when every step passed.
//
// A step that the engine cannot do (for example a synthetic TouchEvent in
// desktop WebKit) is printed as SKIP with the reason. A SKIP is not a pass of
// that step.

import { execFileSync, spawn } from "node:child_process"
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from "node:fs"
import https from "node:https"
import net from "node:net"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { chromium, webkit } from "playwright"

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const LOG_DIR = path.join(ROOT, "pen-test-logs")
const CA_FILE = path.join(ROOT, ".tls", "ca.pem")
const HTTPS_PORT = 17028
const HTTP_PORT = 17027

const failures = []
const skips = []
const madeLogs = []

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

// GET over HTTPS. It trusts the mkcert CA only, so a pass also proves that the
// certificate chain is right for "localhost".
function httpsGet(pathname) {
  return new Promise((resolve, reject) => {
    https
      .get({ host: "localhost", port: HTTPS_PORT, path: pathname, ca: readFileSync(CA_FILE) }, (res) => {
        const chunks = []
        res.on("data", (c) => chunks.push(c))
        res.on("end", () => resolve({ status: res.statusCode, type: res.headers["content-type"], body: Buffer.concat(chunks) }))
      })
      .on("error", reject)
  })
}

async function startServer() {
  const child = spawn("node", ["--import", "tsx", "packages/pen-test/server/server.ts"], { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"] })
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

// ---- Page helpers (run inside the browser) ---------------------------------------

// It waits two animation frames first. WHY: when a stroke ends, the page paints
// it on the done canvas at once, and clears the live canvas on the next frame.
// Before that frame, both canvases hold the stroke and it would count twice.
const countInk = (page) =>
  page.evaluate(async () => {
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    let n = 0
    for (const id of ["ink-done", "ink-live"]) {
      const canvas = document.getElementById(id)
      const data = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data
      for (let i = 3; i < data.length; i += 4) if (data[i] > 0) n += 1
    }
    return n
  })

// Dark pixels of the PDF canvas: the text and the lines of the sample page.
const countPdfDark = (page) =>
  page.evaluate(() => {
    const canvas = document.getElementById("pdf")
    const data = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data
    let dark = 0
    for (let i = 0; i < data.length; i += 4) if (data[i] < 160 && data[i + 1] < 160 && data[i + 2] < 160 && data[i + 3] > 0) dark += 1
    return { dark, width: canvas.width, height: canvas.height }
  })

// A synthetic stroke of Pointer Events. The pause between moves lets the page
// draw a frame for each move, as a real pen does.
const pointerStroke = (page, pointerType, pointerId, startFraction) =>
  page.evaluate(
    async ({ pointerType, pointerId, startFraction }) => {
      const stage = document.getElementById("stage")
      const sheet = document.getElementById("sheet").getBoundingClientRect()
      const x0 = sheet.left + sheet.width * 0.15
      const y0 = sheet.top + sheet.height * startFraction
      const fire = (type, x, y, pressure) =>
        stage.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            cancelable: true,
            pointerId,
            pointerType,
            isPrimary: true,
            clientX: x,
            clientY: y,
            pressure,
            buttons: type === "pointerup" ? 0 : 1,
            tiltX: pointerType === "pen" ? 20 : 0,
            tiltY: pointerType === "pen" ? -10 : 0,
            width: pointerType === "pen" ? 1 : 30,
            height: pointerType === "pen" ? 1 : 30,
          }),
        )
      fire("pointerdown", x0, y0, 0.1)
      for (let i = 1; i <= 40; i++) {
        await new Promise((r) => setTimeout(r, 10))
        fire("pointermove", x0 + i * (sheet.width * 0.7) / 40, y0 + Math.sin(i / 5) * 20, 0.1 + (0.8 * i) / 40)
      }
      fire("pointerup", x0 + sheet.width * 0.7, y0, 0)
    },
    { pointerType, pointerId, startFraction },
  )

// Synthetic Touch Events need a Touch constructor that works. Desktop WebKit has
// a Touch type but throws "Illegal constructor", so the check tries it.
const touchSupport = (page) =>
  page.evaluate(() => {
    try {
      new Touch({ identifier: 1, target: document.body })
      return typeof TouchEvent === "function"
    } catch {
      return false
    }
  })

const touchTap = (page, fingers) =>
  page.evaluate(async (fingers) => {
    const stage = document.getElementById("stage")
    const sheet = document.getElementById("sheet").getBoundingClientRect()
    const touches = Array.from({ length: fingers }, (_, i) => new Touch({ identifier: 100 + i, target: stage, clientX: sheet.left + 100 + i * 80, clientY: sheet.top + 300, radiusX: 12, radiusY: 12, force: 0 }))
    const fire = (type, list) =>
      stage.dispatchEvent(new TouchEvent(type, { bubbles: true, cancelable: true, touches: type === "touchend" ? [] : list, targetTouches: type === "touchend" ? [] : list, changedTouches: list }))
    fire("touchstart", touches)
    await new Promise((r) => setTimeout(r, 60))
    fire("touchend", touches)
  }, fingers)

const touchStroke = (page) =>
  page.evaluate(async () => {
    const stage = document.getElementById("stage")
    const sheet = document.getElementById("sheet").getBoundingClientRect()
    const at = (x, y) => new Touch({ identifier: 200, target: stage, clientX: x, clientY: y, radiusX: 10, radiusY: 10, force: 0.3 })
    const fire = (type, touch, rest) =>
      stage.dispatchEvent(new TouchEvent(type, { bubbles: true, cancelable: true, touches: rest, targetTouches: rest, changedTouches: [touch] }))
    const x0 = sheet.left + sheet.width * 0.15
    const y0 = sheet.top + sheet.height * 0.7
    let touch = at(x0, y0)
    fire("touchstart", touch, [touch])
    for (let i = 1; i <= 30; i++) {
      await new Promise((r) => setTimeout(r, 10))
      touch = at(x0 + i * 12, y0 + Math.sin(i / 4) * 15)
      fire("touchmove", touch, [touch])
    }
    fire("touchend", touch, [])
  })

const segment = (page, key, value) => page.click(`#seg-${key} button[data-value="${value}"]`)

// ---- One browser -----------------------------------------------------------------

async function checkBrowser(name, launcher) {
  console.log(`\n--- ${name} ---`)
  const label = `check-${name}`
  const browser = await launcher.launch()
  try {
    const context = await browser.newContext({ ignoreHTTPSErrors: true, hasTouch: true, viewport: { width: 820, height: 1180 } })
    const page = await context.newPage()
    const problems = []
    page.on("pageerror", (error) => problems.push(`pageerror: ${error.message}`))
    page.on("console", (message) => {
      if (message.type() === "error") problems.push(`console error: ${message.text()}`)
    })
    await page.goto(`https://localhost:${HTTPS_PORT}/`)
    await page.fill("#device-label", label)

    // The PDF page.
    try {
      await page.waitForFunction(() => document.body.dataset.pdf !== "loading", null, { timeout: 20_000 })
    } catch {
      // The state check below reports the cause.
    }
    const pdfState = await page.evaluate(() => document.body.dataset.pdf)
    if (!expect(pdfState === "ready", `${name}: pdf.js renders the sample page`, `state ${pdfState}`)) {
      console.log(`      ${await page.evaluate(() => document.body.dataset.pdfError ?? "no error text")}`)
    } else {
      const pdf = await countPdfDark(page)
      expect(pdf.dark > 500, `${name}: the PDF canvas is not blank`, `${pdf.dark} dark pixels on a ${pdf.width}x${pdf.height} canvas`)
    }

    // Pen strokes (Pointer Events, pointerType "pen") in the default mode "Auto".
    expect((await countInk(page)) === 0, `${name}: no ink before the first stroke`)
    await pointerStroke(page, "pen", 7, 0.3)
    const afterPen = await countInk(page)
    expect(afterPen > 200, `${name}: a pen stroke draws ink`, `${afterPen} ink pixels`)

    // In "Auto" the page has seen a pen. A touch must not draw now.
    await pointerStroke(page, "touch", 8, 0.5)
    const afterTouch = await countInk(page)
    expect(afterTouch === afterPen, `${name}: Auto ignores touch after a pen was seen`, `${afterPen} -> ${afterTouch}`)

    // "Pen and finger" lets touch draw.
    await segment(page, "drawWith", "both")
    await pointerStroke(page, "touch", 9, 0.5)
    const afterBoth = await countInk(page)
    expect(afterBoth > afterPen + 100, `${name}: "Pen and finger" lets a touch draw`, `${afterPen} -> ${afterBoth}`)

    await page.click("#clear")
    await page.waitForTimeout(100)
    expect((await countInk(page)) === 0, `${name}: Clear removes the ink`)

    // Touch Events path, if the engine can make them.
    if (await touchSupport(page)) {
      await segment(page, "path", "touch")
      await touchTap(page, 2)
      await page.waitForTimeout(150)
      await touchTap(page, 3)
      await page.waitForTimeout(150)
      await touchStroke(page)
      await page.waitForTimeout(100)
      const touchInk = await countInk(page)
      expect(touchInk > 100, `${name}: a Touch Events stroke draws ink`, `${touchInk} ink pixels`)
      await page.waitForTimeout(600) // the readout updates every 500 ms
      const readout = await page.textContent("#readout")
      expect(/2-finger taps: 1\b/.test(readout ?? ""), `${name}: one 2-finger tap is counted`, readout ?? "")
      expect(/3-finger taps: 1\b/.test(readout ?? ""), `${name}: one 3-finger tap is counted`)
    } else {
      report("SKIP", `${name}: synthetic Touch Events`, "this engine has no Touch or TouchEvent constructor")
    }

    // Send the log and read the file.
    await page.click("#send")
    await page.waitForFunction(() => /Last send (OK|FAILED)/.test(document.getElementById("send-status").textContent ?? ""), null, { timeout: 15_000 })
    const status = (await page.textContent("#send-status")) ?? ""
    const sent = /Last send OK at [^:]*[\d:]+[^:]*: (\S+\.json)/.exec(status)
    if (expect(sent !== null, `${name}: "Send log now" is accepted by the server`, status)) {
      const file = path.join(LOG_DIR, sent[1])
      madeLogs.push(file)
      if (expect(existsSync(file), `${name}: the log file exists`, file)) {
        const log = JSON.parse(readFileSync(file, "utf-8"))
        expect(log.deviceLabel === label && log.version === 1, `${name}: the log holds the device label`, log.deviceLabel)
        expect((log.analysis?.pointer?.pen?.events ?? 0) > 40, `${name}: the log counts the pen events`, `${log.analysis?.pointer?.pen?.events} pen events`)
        // The pen stroke and the touch stroke of "Pen and finger" mode. The touch stroke
        // that "Auto" ignored is not a stroke.
        expect(log.strokes >= 2, `${name}: the log counts the strokes`, `${log.strokes} strokes`)
        expect(log.pdf?.ok === true, `${name}: the log says the PDF rendered`)
        expect(readFileSync(file).length < 5 * 1024 * 1024, `${name}: the log is under 5 MB`, `${readFileSync(file).length} bytes`)
      }
    }

    // The screenshot stays in pen-test-logs.
    const shot = path.join(LOG_DIR, `check-${name}.png`)
    await page.screenshot({ path: shot })
    expect(existsSync(shot), `${name}: screenshot saved`, shot)
    expect(problems.length === 0, `${name}: no page error or console error`, problems.join(" | "))
  } finally {
    await browser.close()
  }
}

// ---- Main ------------------------------------------------------------------------

let server = null
try {
  mkdirSync(LOG_DIR, { recursive: true })

  console.log("--- setup ---")
  run("node", ["--import", "tsx", "packages/pen-test/server/make-cert.ts", "--ensure"])
  report("PASS", "certificate exists and fits this Mac")
  run("pnpm", ["--filter", "@x-pdf/pen-test", "build"])
  report("PASS", "page build")

  for (const port of [HTTPS_PORT, HTTP_PORT]) {
    if (!expect(await portIsFree(port), `port ${port} is free`)) throw new Error(`Port ${port} is in use. Stop the other server first.`)
  }
  server = await startServer()
  report("PASS", `server started on ${HTTPS_PORT} and ${HTTP_PORT}`)

  // The plain HTTP setup page and the CA file.
  const setup = await fetch(`http://localhost:${HTTP_PORT}/`)
  const setupText = await setup.text()
  expect(setup.status === 200 && setupText.includes("iPad setup") && setupText.includes("/ca.crt"), "setup page on HTTP", `status ${setup.status}`)
  const caPem = await fetch(`http://localhost:${HTTP_PORT}/ca.pem`)
  const caText = await caPem.text()
  expect(caPem.status === 200 && caText === readFileSync(CA_FILE, "utf-8") && !caText.includes("PRIVATE KEY"), "/ca.pem is the public CA file", `type ${caPem.headers.get("content-type")}`)
  const caDer = await fetch(`http://localhost:${HTTP_PORT}/ca.crt`)
  expect(caDer.status === 200 && (await caDer.arrayBuffer()).byteLength > 500, "/ca.crt is the CA in DER form", `type ${caDer.headers.get("content-type")}`)

  // HTTPS with the mkcert CA as the only trusted root.
  const index = await httpsGet("/")
  expect(index.status === 200 && index.body.toString().includes("x-pdf pen test"), "HTTPS page is trusted with the mkcert CA", `status ${index.status}`)
  const pdf = await httpsGet("/sample.pdf")
  expect(pdf.status === 200 && pdf.body.subarray(0, 5).toString() === "%PDF-", "HTTPS serves /sample.pdf")
  const traversal = await httpsGet("/%2e%2e/%2e%2e/package.json")
  expect(traversal.status === 403 || traversal.status === 404, "a path with .. is refused", `status ${traversal.status}`)

  await checkBrowser("webkit", webkit)
  await checkBrowser("chromium", chromium)

  // The report command reads the logs that the browsers sent.
  console.log("\n--- report ---")
  const text = run("pnpm", ["--silent", "pen-test:report"])
  for (const name of ["check-webkit", "check-chromium"]) {
    expect(text.includes(`=== ${name} ===`) && text.includes("Stylus type guess:"), `pnpm pen-test:report prints a summary for ${name}`)
  }
  const block = text.split("\n\n=== ").find((part) => part.includes("check-chromium")) ?? ""
  console.log(block.split("\n").map((line) => `      ${line}`).join("\n"))
} catch (error) {
  report("FAIL", "the check could not finish", error instanceof Error ? error.message : String(error))
} finally {
  for (const file of madeLogs) rmSync(file, { force: true })
  // Leave only the screenshots and the logs of the user.
  if (existsSync(LOG_DIR)) for (const name of readdirSync(LOG_DIR)) if (name.endsWith(".tmp")) rmSync(path.join(LOG_DIR, name), { force: true })
  if (server) {
    server.child.kill("SIGTERM")
    await Promise.race([server.exited, new Promise((r) => setTimeout(r, 3000))])
    if (server.child.exitCode === null) server.child.kill("SIGKILL")
  }
}

console.log("")
if (skips.length > 0) console.log(`${skips.length} step(s) skipped: ${skips.join("; ")}`)
if (failures.length > 0) {
  console.log(`FAIL: ${failures.length} step(s) failed: ${failures.join("; ")}`)
  process.exit(1)
}
console.log("PASS")
