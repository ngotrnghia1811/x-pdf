import { existsSync, readFileSync, readdirSync } from "node:fs"
import path from "node:path"
import { makeTestPdf } from "../packages/editor/make-test-pdf.mjs"

// The helpers of the visual issue steps (check-editor-visual-issues.mjs, unit 4.11, Q-A 2:10.3 and 2:10.4).
//
// - The hub is the real hub of check-editor.mjs, on a temp data folder (kit.hubDataDir()).
// - The sizes are the two iPad windows: 1024 x 736 (iPad mini 5) and 1590 x 1160 (M1 iPad).
// - All pen and finger input is synthetic Pointer Events, like the other checks. The mouse is real.

export const SIZES = [
  { width: 1024, height: 736 },
  { width: 1590, height: 1160 },
]
export const ROUND = '[data-action="report-issue"]'

// WHY these patches: a synthetic pointer has no active pointer id, so setPointerCapture throws.
// The retry time is short so that the offline step waits seconds and not twenty seconds.
export const INIT = `
  window.__xPdfTest = { issueRetryMs: 1000, diagramProbe: true }
  for (const method of ["setPointerCapture", "releasePointerCapture"]) {
    const original = Element.prototype[method]
    Element.prototype[method] = function (id) { try { return original.call(this, id) } catch { return undefined } }
  }
`

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

export async function waitFor(check, timeout = 12_000, step = 100) {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    if (await check()) return true
    await sleep(step)
  }
  return false
}

// ---- Input -------------------------------------------------------------------------------

// A drag from `from` to `to`. `kind` is "mouse" (real), "pen" or "touch" (synthetic Pointer Events).
export async function dragWith(page, kind, from, to, { steps = 8, pointerId = 910, release = true, hold = false } = {}) {
  if (kind === "mouse") {
    await page.mouse.move(from[0], from[1])
    await page.mouse.down()
    for (let i = 1; i <= steps; i += 1) await page.mouse.move(from[0] + ((to[0] - from[0]) * i) / steps, from[1] + ((to[1] - from[1]) * i) / steps)
    if (release) await page.mouse.up()
    return
  }
  await page.evaluate(
    async ({ kind, from, to, steps, pointerId, release }) => {
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
      const at = (x, y) => document.elementFromPoint(x, y) ?? document.body
      const make = (type, x, y) =>
        new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, pointerId, pointerType: kind, isPrimary: true, clientX: x, clientY: y, width: kind === "pen" ? 0.5 : 24, height: kind === "pen" ? 0.5 : 24, button: 0, buttons: type === "pointerup" ? 0 : 1, pressure: type === "pointerup" ? 0 : 0.5 })
      at(from[0], from[1]).dispatchEvent(make("pointerdown", from[0], from[1]))
      for (let i = 1; i <= steps; i += 1) {
        const x = from[0] + ((to[0] - from[0]) * i) / steps
        const y = from[1] + ((to[1] - from[1]) * i) / steps
        await wait(8)
        at(x, y).dispatchEvent(make("pointermove", x, y))
      }
      if (release) at(to[0], to[1]).dispatchEvent(make("pointerup", to[0], to[1]))
    },
    { kind, from, to, steps, pointerId, release },
  )
}

// One pointer sequence on the element at a point, for the tap on the round button.
export async function pointerTap(page, kind, x, y, pointerId = 920) {
  if (kind === "mouse") {
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.up()
    return
  }
  await dragWith(page, kind, [x, y], [x, y], { steps: 1, pointerId })
}

export const rectOf = (page, selector) =>
  page.evaluate((selector) => {
    const node = document.querySelector(selector)
    if (!node) return null
    const r = node.getBoundingClientRect()
    return { x: r.x, y: r.y, width: r.width, height: r.height }
  }, selector)

export const centerOf = async (page, selector) => {
  const r = await rectOf(page, selector)
  return r ? [r.x + r.width / 2, r.y + r.height / 2] : null
}

// The visible controls that the round button covers. WHY the point test: a control that only
// lies under the 40 x 40 px circle in its box but shows no pixel there is no problem.
export const coveredControls = (page) =>
  page.evaluate(() => {
    const button = document.querySelector('[data-action="report-issue"]')
    if (!button) return ["no round button"]
    const b = button.getBoundingClientRect()
    const hits = []
    const seen = new Set()
    const skip = (el) => el.closest("[data-x-pdf-visual-issue-exclude]")
    const describe = (el) => `${el.tagName.toLowerCase()}${el.className && typeof el.className === "string" ? "." + el.className.trim().split(/\s+/).slice(0, 2).join(".") : ""}${el.dataset?.action ? `[${el.dataset.action}]` : ""}`
    const controls = document.querySelectorAll('button, a[href], input, select, textarea, label, summary, [role="button"], [tabindex], [data-action], .ToolIcon, .help-icon')
    for (const el of controls) {
      if (skip(el) || seen.has(el)) continue
      seen.add(el)
      const style = getComputedStyle(el)
      if (style.visibility === "hidden" || style.display === "none" || Number(style.opacity) === 0) continue
      const r = el.getBoundingClientRect()
      if (r.width === 0 || r.height === 0) continue
      if (!(r.left < b.right && b.left < r.right && r.top < b.bottom && b.top < r.bottom)) continue
      // A control that fills the page (a scroller, the app) is not a button that the circle hides.
      if (r.width > b.width * 8 && r.height > b.height * 8) continue
      // The circle hides the part of the control that it covers: test the button center and 4 points of it.
      const points = [[0.5, 0.5], [0.2, 0.5], [0.8, 0.5], [0.5, 0.2], [0.5, 0.8]].map(([fx, fy]) => [b.left + b.width * fx, b.top + b.height * fy])
      const under = points.some(([x, y]) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom)
      if (under) hits.push(describe(el))
    }
    return hits
  })

// ---- The page ----------------------------------------------------------------------------

// WHY the sync socket is closed: the steps add PDFs. They must not reach the library of the hub, because
// the next steps of check-editor.mjs expect an empty library. The report routes use plain HTTP and still work.
export async function openPage(browser, base, size, problems, { init = INIT } = {}) {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, hasTouch: true, serviceWorkers: "block", viewport: size })
  await context.routeWebSocket(/\/sync\//, (socket) => socket.close())
  await context.addInitScript(init)
  const page = await context.newPage()
  page.on("pageerror", (error) => problems.push(`pageerror: ${error.message}`))
  page.on("console", (message) => {
    const text = message.text()
    if (message.type() === "error" || message.type() === "warning") {
      // WHY: the browser logs these results of the network. The page does not.
      // WHY: html-to-image (the chunk "es-") warns for an image that it cannot fetch. The broken image step makes it on purpose.
      if (/Failed to fetch|Load failed/.test(text) && message.location().url.includes("/assets/es-")) return
      if (/Failed to load resource|ERR_|WebSocket|net::|404|WebKit encountered an internal error|nope\.png|localhost:1\/|Service Worker registration blocked|willReadFrequently/.test(text + message.location().url)) return
      problems.push(`console ${message.type()}: ${text} (${message.location().url}:${message.location().lineNumber})`)
    }
  })
  await page.goto(`${base}/`)
  await page.waitForSelector("body[data-ready='1']", { timeout: 20_000 })
  await page.waitForSelector(".list-bar", { state: "visible" })
  return { context, page }
}

export async function addPdf(page, title, pages = 1) {
  const buffer = makeTestPdf({ pages: Array.from({ length: pages }, (_, i) => ({ lines: [`${title} page ${i + 1}`, "Some text on the page to read", "A third line of text"] })) })
  await page.setInputFiles("input.file-input", { name: `${title}.pdf`, mimeType: "application/pdf", buffer })
  await page.waitForSelector(`.row.file[data-name="${title}"]`, { timeout: 30_000 })
}

export async function openPdf(page, title) {
  await page.click(`.row.file[data-name="${title}"] .row-main`)
  await page.waitForSelector('.page[data-page="1"][data-rendered="1"]', { timeout: 30_000 })
  await sleep(500)
}

export async function backToList(page) {
  await page.click('[data-action="back"]')
  await page.waitForSelector(".list-bar", { state: "visible" })
}

// ---- The tool ----------------------------------------------------------------------------

export const layerState = (page) =>
  page.evaluate(() => {
    const layer = document.querySelector(".issue-layer")
    if (!layer) return null
    const box = document.querySelector(".issue-box")
    return { phase: layer.dataset.phase, dragging: layer.classList.contains("dragging"), boxHidden: box.hidden, hasBox: layer.classList.contains("has-box"), pressed: document.querySelector('[data-action="report-issue"]')?.getAttribute("aria-pressed") }
  })

export const editorOpen = (page) => page.locator("dialog.issue-editor[open]").count().then((n) => n === 1)

// Taps the round button with the real mouse, then drags an area and waits for the editor.
export async function pictureOf(page, area, kind = "mouse", timeout = 45_000) {
  if (!(await layerState(page))) await page.click(ROUND)
  await page.waitForSelector(".issue-layer")
  await dragWith(page, kind, [area.x, area.y], [area.x + area.width, area.y + area.height])
  // WHY a race: a failed picture shows a toast. The step then says why and does not wait 45 s.
  const opened = await waitFor(async () => (await editorOpen(page)) || /failed/.test(await toastText(page)), timeout)
  if (!opened || !(await editorOpen(page))) throw new Error(`the editor did not open. Toast: "${await toastText(page)}", layer ${JSON.stringify(await layerState(page))}`)
}

// The pixels of the picture in the editor: the canvas size, and the mean color.
export const editorCanvas = (page) =>
  page.evaluate(() => {
    const canvas = document.querySelector("dialog.issue-editor canvas")
    const data = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data
    let r = 0
    let g = 0
    let b = 0
    let n = 0
    for (let i = 0; i < data.length; i += 16) {
      r += data[i]
      g += data[i + 1]
      b += data[i + 2]
      n += 1
    }
    return { width: canvas.width, height: canvas.height, mean: [r / n, g / n, b / n], strokes: Number(canvas.dataset.strokes) }
  })

// The mean absolute difference (0 to 255) between the picture in the editor and a screenshot of the same area.
// `region` (canvas pixels) limits the count to a part, for example the place of the round button.
export async function pictureDifference(page, shotBuffer, region = null) {
  return page.evaluate(
    async ({ base64, region }) => {
      const image = new Image()
      image.src = `data:image/png;base64,${base64}`
      await image.decode()
      const canvas = document.querySelector("dialog.issue-editor canvas")
      const read = (source, width, height) => {
        const c = document.createElement("canvas")
        c.width = width
        c.height = height
        const context = c.getContext("2d")
        context.drawImage(source, 0, 0, width, height)
        return context.getImageData(0, 0, width, height).data
      }
      const a = read(canvas, canvas.width, canvas.height)
      const b = read(image, canvas.width, canvas.height)
      let sum = 0
      let n = 0
      const x0 = region ? Math.max(0, Math.floor(region.x)) : 0
      const y0 = region ? Math.max(0, Math.floor(region.y)) : 0
      const x1 = region ? Math.min(canvas.width, Math.ceil(region.x + region.width)) : canvas.width
      const y1 = region ? Math.min(canvas.height, Math.ceil(region.y + region.height)) : canvas.height
      for (let y = y0; y < y1; y += 1) {
        for (let x = x0; x < x1; x += 1) {
          const i = (y * canvas.width + x) * 4
          sum += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2])
          n += 3
        }
      }
      return n === 0 ? -1 : sum / n
    },
    { base64: shotBuffer.toString("base64"), region },
  )
}

// A screenshot of an area with the round button hidden, as the reference of the picture.
export async function referenceShot(page, area) {
  const style = await page.addStyleTag({ content: ".issue-button { visibility: hidden !important; }" })
  try {
    return await page.screenshot({ clip: area })
  } finally {
    await style.evaluate((node) => node.remove())
  }
}

// The red pixels of the editor canvas, and the thickness of a horizontal stroke at column `x` of the canvas.
export const redOf = (page, x) =>
  page.evaluate((x) => {
    const canvas = document.querySelector("dialog.issue-editor canvas")
    const data = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data
    const isRed = (i) => data[i] > 200 && data[i + 1] < 110 && data[i + 2] < 110
    let count = 0
    for (let i = 0; i < data.length; i += 4) if (isRed(i)) count += 1
    // The red runs in the column: the thickness of each stroke that crosses it.
    const runs = []
    let run = 0
    for (let y = 0; y < canvas.height; y += 1) {
      if (isRed((y * canvas.width + x) * 4)) run += 1
      else if (run > 0) {
        runs.push(run)
        run = 0
      }
    }
    if (run > 0) runs.push(run)
    return { count, runs }
  }, x)

// The reports of the temp hub, read from its folder.
export function reportsOnHub(dataDir) {
  const folder = path.join(dataDir, "visual-issues")
  if (!existsSync(folder)) return []
  return readdirSync(folder)
    .filter((name) => !name.startsWith("."))
    .sort()
    .map((id) => {
      const report = JSON.parse(readFileSync(path.join(folder, id, "report.json"), "utf8"))
      return { id, report, files: readdirSync(path.join(folder, id)).sort(), picture: readFileSync(path.join(folder, id, "picture.png")) }
    })
}

export const toastText = (page) => page.evaluate(() => (document.querySelector(".issue-toast:not([hidden])")?.textContent ?? ""))

export async function openSettingsTab(page) {
  if (!(await page.locator(".settings-dialog[open]").count())) {
    const visible = await page.locator('.list-bar [data-action="settings"]:visible').count()
    await page.click(visible ? '.list-bar [data-action="settings"]' : '[data-action="settings"]:visible')
    await page.waitForSelector(".settings-dialog[open]")
  }
  await page.click('.settings-tab[data-section="issues"]')
}

export async function closeSettings(page) {
  if (await page.locator(".settings-dialog[open]").count()) {
    await page.click('[data-action="close-settings"]')
    await page.waitForSelector(".settings-dialog", { state: "detached" })
  }
}

// The ids of the reports that wait in IndexedDB "x-pdf-issues" on this device.
export const outboxIds = (page) =>
  page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open("x-pdf-issues", 1)
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const db = open.result
          const all = db.transaction("outbox").objectStore("outbox").getAll()
          all.onsuccess = () => {
            db.close()
            resolve(all.result.map((item) => item.id).sort())
          }
          all.onerror = () => reject(all.error)
        }
      }),
  )

// Puts a report into the outbox like a device that went off before the send.
export const queueReport = (page, id, comment) =>
  page.evaluate(
    ({ id, comment }) =>
      new Promise((resolve, reject) => {
        const canvas = document.createElement("canvas")
        canvas.width = 60
        canvas.height = 40
        const context = canvas.getContext("2d")
        context.fillStyle = "#336699"
        context.fillRect(0, 0, 60, 40)
        const body = { id, comment, screen: "File list", device: "check", window: { width: innerWidth, height: innerHeight }, theme: "Light", zoom: null, createdAt: new Date().toISOString(), picture: canvas.toDataURL("image/png") }
        const open = indexedDB.open("x-pdf-issues", 1)
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const db = open.result
          const tx = db.transaction("outbox", "readwrite")
          tx.objectStore("outbox").put({ id, body })
          tx.oncomplete = () => {
            db.close()
            resolve(true)
          }
          tx.onerror = () => reject(tx.error)
        }
      }),
    { id, comment },
  )

// The strokes of the first PDF page.
export const strokesOnPage = (page) => page.evaluate(() => Number(document.querySelector('.page[data-page="1"]')?.dataset.strokes ?? -1))
