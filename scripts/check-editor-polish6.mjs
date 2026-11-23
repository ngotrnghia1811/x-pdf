import path from "node:path"
import { penDrag, penTap } from "./check-editor-pen-tap.mjs"
import { checkListLook } from "./check-editor-polish6-list.mjs"
import { checkZoomJump } from "./check-editor-polish6-zoom.mjs"
import { SCAN } from "./check-editor-sweep.mjs"
import { openToolPdf } from "./check-editor-textbox.mjs"

// The steps of unit 4.10 (polish 6). X_PDF_CHECK_ONLY=polish6 runs them alone.
// - P6-1 to P6-7: line 0, a refused IndexedDB write loses no stroke (Q-A 2:8.2).
// - P6-8 to P6-16: lines 1 and 2, pins and pen on the floating bar of a PDF (Q-A 2:8.3, Q-A 2:8.4).
// - P6-17 and P6-18: line 4, a diagram id in Recent stays while the diagram list is not here (Q-A 2:8.7).
// - P6-19 to P6-25: lines 5 and 6, the tint of a tagged row and the space of a folder row
//   (check-editor-polish6-list.mjs, Q-A 2:8.5, Q-A 2:8.7).
// - P6-26 to P6-29: line 7, the Fit return, the glide after two fingers and the log lines
//   (check-editor-polish6-zoom.mjs, Q-A 2:8.7).

// WHY this script: it makes the page refuse writes of y-indexeddb on demand, like
// WebKit on the iPad mini 5 while the page hides. It also lets a step set
// document.visibilityState, because a headless page never hides.
// The refusal aborts the transaction after the add. The library then gets a
// rejected promise that nobody handles, as on the iPad.
const REFUSE_SCRIPT = () => {
  window.__x = { fail: false, vis: "visible" }
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => window.__x.vis })
  const add = IDBObjectStore.prototype.add
  IDBObjectStore.prototype.add = function (...args) {
    const request = add.apply(this, args)
    if (window.__x.fail && this.name === "updates") this.transaction.abort()
    return request
  }
}

const strokes = (page, n = 1) => page.evaluate((n) => Number(document.querySelector(`.page[data-page="${n}"]`)?.dataset.strokes ?? -1), n)

async function waitFor(check, timeout = 12_000) {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    if (await check()) return true
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  return false
}

// A context with no hub. Its sockets close at once, like a Wi-Fi that is gone, so the
// hub never gets a stroke and only IndexedDB can keep it.
export async function offlineContext(parent, viewport, init = null) {
  const context = await parent.context().browser().newContext({ ignoreHTTPSErrors: true, hasTouch: true, serviceWorkers: "block", viewport })
  const logs = []
  await context.route("**/log", async (route) => {
    logs.push(...(route.request().postDataJSON()?.lines ?? []))
    await route.fulfill({ status: 204, body: "" })
  })
  await context.routeWebSocket(/\/sync\//, (socket) => socket.close())
  await context.addInitScript(REFUSE_SCRIPT)
  if (init) await context.addInitScript(init)
  return { context, logs }
}

// ---- Line 0 ------------------------------------------------------------------------------

export async function checkWriteRetry(name, parent, kit) {
  const { context, logs } = await offlineContext(parent, { width: 820, height: 1180 })
  const page = await context.newPage()
  const rejections = []
  page.on("pageerror", (error) => rejections.push(error.message))
  try {
    await page.goto(parent.url().split("#")[0])
    await page.waitForSelector("body[data-ready='1']")
    await page.waitForSelector(".list-bar", { state: "visible" })
    await openToolPdf(name, page, kit, `polish6-write-${name}`, ["Write retry", "Second line"], 1)
    await kit.drag(page, { pointerType: "pen", pointerId: 11, from: [0.2, 0.3], to: [0.8, 0.3] })
    kit.expect(await waitFor(async () => (await strokes(page)) === 1, 3000), `${name}: P6-1 a stroke with a working store is written`, `strokes ${await strokes(page)}`)
    await page.waitForTimeout(500)
    const quiet = logs.filter((line) => line.kind === "store").length === 0
    // The page hides and the browser refuses every write.
    await page.evaluate(() => {
      window.__x.vis = "hidden"
      window.__x.fail = true
      document.dispatchEvent(new Event("visibilitychange"))
    })
    await kit.drag(page, { pointerType: "pen", pointerId: 12, from: [0.2, 0.4], to: [0.8, 0.4] })
    await page.waitForTimeout(300)
    const memory = await strokes(page)
    const sawFailure = await waitFor(() => logs.some((line) => line.kind === "store" && /^x-pdf-ink-\w+ write failed: \w+/.test(line.text)))
    const failed = logs.filter((line) => line.kind === "store")
    kit.expect(quiet && memory === 2 && sawFailure, `${name}: P6-2 a refused write logs one "write failed" line and the stroke stays in memory`, JSON.stringify({ quiet, memory, failed: failed.map((line) => line.text.split(" | ")[0]) }))
    const sawRetry = await waitFor(() => logs.some((line) => line.kind === "store" && / retry failed: \w+/.test(line.text)))
    kit.expect(sawRetry && !logs.some((line) => line.kind === "store" && / retry ok/.test(line.text)), `${name}: P6-3 while the page stays hidden and the browser refuses, a retry fails and logs "retry failed"`, JSON.stringify(logs.filter((line) => line.kind === "store").map((line) => line.text.split(" | ")[0])))
    // The page shows again and the browser accepts writes.
    await page.evaluate(() => {
      window.__x.fail = false
      window.__x.vis = "visible"
      document.dispatchEvent(new Event("visibilitychange"))
    })
    const sawOk = await waitFor(() => logs.some((line) => line.kind === "store" && /^x-pdf-ink-\w+ retry ok after \d+ failed write/.test(line.text)))
    kit.expect(sawOk, `${name}: P6-4 when the page shows again, a retry writes the state and logs "retry ok"`, JSON.stringify(logs.filter((line) => line.kind === "store").map((line) => line.text.split(" | ")[0])))
    const noContent = logs.filter((line) => line.kind === "store").every((line) => /^x-pdf-(ink-\w+|library) (write failed|retry failed|retry ok)/.test(line.text) && !/Write retry|Second line/.test(line.text))
    kit.expect(noContent, `${name}: P6-5 the log lines name the database and the result, and hold no page content`)
    // The hub has nothing. A reload shows what IndexedDB holds.
    await page.reload()
    await page.waitForSelector("body[data-ready='1']")
    // The address names the PDF, so the reload opens it again.
    await page.waitForSelector('.page[data-page="1"][data-rendered="1"]', { timeout: 20_000 })
    const after = await waitFor(async () => (await strokes(page)) === 2, 5000)
    kit.expect(after, `${name}: P6-6 after a reload with no hub, both strokes are still there`, `strokes ${await strokes(page)}`)
    const odd = rejections.filter((text) => !/abort/i.test(text))
    kit.expect(odd.length === 0, `${name}: P6-7 the only page errors are the refused writes of the library`, `${rejections.length} errors, others: ${odd.join(" | ")}`)
  } finally {
    await context.close()
  }
}

// ---- Lines 1 and 2: pins and the pen on the floating bar of a PDF ---------------------------

const FLOAT = ".floating-toolbar"
const TOP = ".view-bar"

const boundsOf = (page) =>
  page.evaluate(() => {
    const r = document.querySelector(".floating-toolbar").getBoundingClientRect()
    return { x: r.x, y: r.y, width: r.width, height: r.height, inside: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight }
  })
const pinColorsOf = (page, root) => page.$$eval(`${root} .pin`, (pins) => pins.filter((pin) => pin.getClientRects().length > 0).map((pin) => pin.dataset.color))
const scrollTopOf = (page) => page.evaluate(() => document.querySelector(".scroller").scrollTop)
const activeTool = (page) => page.evaluate(() => document.querySelector(".pdf-view")?.dataset.activeTool)

// Pins one more color with the color picker of the floating bar. A mouse click does the
// picker steps, because the pen taps are the subject of other steps.
async function pinOneMore(page) {
  await page.click(`${FLOAT} [data-action="color"]`)
  const color = await page.evaluate(() => {
    const pinned = new Set([...document.querySelectorAll(".floating-toolbar .pin")].map((pin) => pin.dataset.color))
    return [...document.querySelectorAll(".color-cell")].map((cell) => cell.dataset.color).find((value) => !pinned.has(value))
  })
  await page.click(`.color-picker .color-cell[data-color="${color}"]`)
  await page.click('.color-picker [data-action="pin-color"]')
  await page.keyboard.press("Escape")
  return color
}

export async function checkFloatingBar(name, parent, shot, kit) {
  const init = `if (!localStorage.getItem("x-pdf.floating-toolbar")) localStorage.setItem("x-pdf.floating-toolbar", JSON.stringify({ enabled: true, x: 0.5, y: 0.02 }))`
  const { context } = await offlineContext(parent, { width: 1024, height: 736 }, init)
  const page = await context.newPage()
  const errors = []
  page.on("pageerror", (error) => errors.push(error.message))
  try {
    await page.goto(parent.url().split("#")[0])
    await page.waitForSelector("body[data-ready='1']")
    await page.waitForSelector(".list-bar", { state: "visible" })
    await openToolPdf(name, page, kit, `polish6-float-${name}`, ["Floating pins", "Second line"], 1)
    // The window of the iPad mini 5 in landscape.
    await page.setViewportSize({ width: 1024, height: 736 })
    await page.waitForSelector(`${FLOAT}:visible`)
    // WHY no click on the top bar: the floating bar lies over its middle. The pen is the tool at the start.

    // P6-8: the floating bar shows the pins of the top bar, in the same order, right after Color.
    // WHY a wait: the pins of the floating bar can show a moment after the bar (seen once in a run of unit 4.11).
    await page.waitForFunction(() => [...document.querySelectorAll(".floating-toolbar .pin")].some((pin) => pin.getClientRects().length > 0), null, { timeout: 5000 }).catch(() => undefined)
    const topPins = await pinColorsOf(page, TOP)
    const floatPins = await pinColorsOf(page, FLOAT)
    const place = await page.evaluate(() => {
      const kids = [...document.querySelector(".floating-toolbar .floating-buttons").children]
      return { color: kids.findIndex((kid) => kid.matches('[data-action="color"]')), pins: kids.findIndex((kid) => kid.classList.contains("pins")) }
    })
    kit.expect(floatPins.length >= 6 && JSON.stringify(floatPins) === JSON.stringify(topPins) && place.color >= 0 && place.pins === place.color + 1, `${name}: P6-8 the floating bar shows the pins of the top bar in the same order, right after Color`, JSON.stringify({ topPins, floatPins, place }))
    await shot(page, "polish6-01-float-pins-row-1024")

    // P6-9: a pen tap on every floating button does its action and starts no stroke.
    await kit.drag(page, { pointerType: "pen", pointerId: 21, from: [0.2, 0.3], to: [0.8, 0.3] })
    kit.expect(await waitFor(async () => (await strokes(page)) === 1, 3000), `${name}: P6-9 setup: one stroke on page 1`, `strokes ${await strokes(page)}`)
    const top0 = await scrollTopOf(page)
    for (const stylusTouch of [false, true]) {
      const failed = []
      const tap = async (label, selector, ok, extra = {}) => {
        const result = await penTap(page, selector, { stylusTouch, pointerId: 730, ...extra })
        if (!result.found) return failed.push(`${label} missing`)
        if (result.covered) return failed.push(`${label} covered`)
        if (!(await waitFor(ok, 1500))) failed.push(`${label} did nothing`)
      }
      const toolIs = (tool) => async () => (await activeTool(page)) === tool && (await page.getAttribute(`${FLOAT} [data-tool="${tool}"]`, "aria-pressed")) === "true"
      await tap("highlighter", `${FLOAT} [data-tool="highlighter"]`, toolIs("highlighter"))
      await tap("eraser", `${FLOAT} [data-tool="eraser"]`, toolIs("eraser"))
      await tap("lasso", `${FLOAT} [data-tool="lasso"]`, toolIs("lasso"))
      await tap("pen", `${FLOAT} [data-tool="pen"]`, toolIs("pen"))
      await tap("color open", `${FLOAT} [data-action="color"]`, async () => (await page.locator(".color-picker").count()) === 1)
      await tap("color close", `${FLOAT} [data-action="color"]`, async () => (await page.locator(".color-picker").count()) === 0)
      await tap("size open", `${FLOAT} [data-action="floating-size"]`, async () => (await page.locator(".floating-size-popup").count()) === 1)
      await tap("size close", `${FLOAT} [data-action="floating-size"]`, async () => (await page.locator(".floating-size-popup").count()) === 0)
      await tap("undo", `${FLOAT} [data-action="undo"]`, async () => (await strokes(page)) === 0)
      await tap("redo", `${FLOAT} [data-action="redo"]`, async () => (await strokes(page)) === 1)
      const color = floatPins[stylusTouch ? 4 : 2]
      await tap("pin", `${FLOAT} .pin[data-color="${color}"]`, async () => (await page.getAttribute(`${FLOAT} .pin[data-color="${color}"]`, "aria-pressed")) === "true" && (await page.getAttribute(`${TOP} .pin[data-color="${color}"]`, "aria-pressed")) === "true")
      await tap("rotate", `${FLOAT} [data-action="floating-rotate"]`, async () => (await page.getAttribute(FLOAT, "data-vertical")) === "true")
      await tap("rotate back", `${FLOAT} [data-action="floating-rotate"]`, async () => (await page.getAttribute(FLOAT, "data-vertical")) === "false")
      await tap("fold", `${FLOAT} [data-action="floating-fold"]`, async () => (await page.getAttribute(FLOAT, "data-folded")) === "true")
      await tap("unfold", `${FLOAT} [data-action="floating-unfold"]`, async () => (await page.getAttribute(FLOAT, "data-folded")) === "false")
      const count = await strokes(page)
      kit.expect(failed.length === 0 && count === 1 && (await scrollTopOf(page)) === top0, `${name}: P6-9 a ${stylusTouch ? "pen with a stylus Touch" : "pen"} taps every floating button, each does its action, and no stroke starts or scrolls`, JSON.stringify({ failed, strokes: count, scroll: [top0, await scrollTopOf(page)] }))
    }

    // P6-10: the pen drags the bar by its grip, like a finger. It draws nothing and scrolls nothing.
    const place0 = await boundsOf(page)
    await penDrag(page, `${FLOAT} [data-action="floating-grip"]`, -100, 150)
    const place1 = await boundsOf(page)
    await penDrag(page, `${FLOAT} [data-action="floating-grip"]`, 120, -60, { stylusTouch: true })
    const place2 = await boundsOf(page)
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("x-pdf.floating-toolbar")))
    kit.expect(place1.inside && place2.inside && Math.abs(place1.x - (place0.x - 100)) < 3 && Math.abs(place1.y - (place0.y + 150)) < 3 && place2.x > place1.x && place2.y < place1.y && (await strokes(page)) === 1 && (await scrollTopOf(page)) === top0 && Math.abs(saved.x - (place2.x - 8) / (1024 - place2.width - 16)) < 0.02, `${name}: P6-10 a pen drag of the grip moves the bar, and the place is saved`, JSON.stringify({ place0, place1, place2, saved: [saved.x, saved.y] }))

    // P6-11: a pin from the floating bar shows in both bars. A 0.5 s press with the pen removes it.
    const before = await pinColorsOf(page, FLOAT)
    const added = await pinOneMore(page)
    const afterAdd = [await pinColorsOf(page, FLOAT), await pinColorsOf(page, TOP)]
    kit.expect(afterAdd[0].length === before.length + 1 && afterAdd[0].at(-1) === added && JSON.stringify(afterAdd[0]) === JSON.stringify(afterAdd[1]), `${name}: P6-11 a new pin shows in both bars at once, in the same order`, JSON.stringify({ before: before.length, added, floating: afterAdd[0].length, top: afterAdd[1].length }))
    await penTap(page, `${FLOAT} .pin[data-color="${added}"]`, { holdMs: 750, pointerId: 740 })
    const afterRemove = [await pinColorsOf(page, FLOAT), await pinColorsOf(page, TOP)]
    kit.expect(JSON.stringify(afterRemove[0]) === JSON.stringify(before) && JSON.stringify(afterRemove[1]) === JSON.stringify(before), `${name}: P6-11 a 0.5 s pen press on a pin of the floating bar removes it from both bars`, JSON.stringify({ floating: afterRemove[0].length, top: afterRemove[1].length, expected: before.length }))

    // P6-12: 12 pins at most. The 13th is refused.
    while ((await pinColorsOf(page, FLOAT)).length < 12) await pinOneMore(page)
    await page.click(`${FLOAT} [data-action="color"]`)
    const refused = await page.evaluate(() => {
      const pinned = new Set([...document.querySelectorAll(".floating-toolbar .pin")].map((pin) => pin.dataset.color))
      const free = [...document.querySelectorAll(".color-cell")].find((cell) => !pinned.has(cell.dataset.color))
      free?.click()
      return { disabled: document.querySelector('.color-picker [data-action="pin-color"]')?.disabled, note: document.querySelector(".color-note")?.textContent ?? "" }
    })
    await page.keyboard.press("Escape")
    kit.expect((await pinColorsOf(page, FLOAT)).length === 12 && refused.disabled === true && refused.note.length > 0, `${name}: P6-12 the floating bar holds 12 pins at most, the 13th is refused with a note`, JSON.stringify(refused))

    // P6-13 to P6-15: 12 pins at both iPad sizes, in a row, in a column and folded.
    const sizes = [
      { width: 1024, height: 736, label: "1024" },
      { width: 1590, height: 1160, label: "1590" },
    ]
    for (const size of sizes) {
      await page.setViewportSize({ width: size.width, height: size.height })
      await page.waitForTimeout(250)
      if ((await page.getAttribute(FLOAT, "data-vertical")) === "true") await page.click(`${FLOAT} [data-action="floating-rotate"]`)
      if ((await page.getAttribute(FLOAT, "data-folded")) === "true") await page.click(`${FLOAT} [data-action="floating-unfold"]`)
      const scanRow = await page.evaluate(SCAN, { root: FLOAT, touch: false })
      const rowBox = await boundsOf(page)
      kit.expect(rowBox.inside && scanRow.pairs.length === 0 && (await pinColorsOf(page, FLOAT)).length === 12, `${name}: P6-13 ${size.label} px: a row bar with 12 pins is inside the window and nothing overlaps`, JSON.stringify({ rowBox, pairs: scanRow.pairs }))
      await shot(page, `polish6-02-float-pins-row-${size.label}`)
      await page.click(`${FLOAT} [data-action="floating-rotate"]`)
      await page.waitForTimeout(200)
      const column = await page.evaluate(() => {
        const bar = document.querySelector(".floating-toolbar").getBoundingClientRect()
        const pins = [...document.querySelectorAll(".floating-toolbar .pin")].filter((pin) => pin.getClientRects().length > 0).map((pin) => pin.getBoundingClientRect())
        const rows = new Set(pins.map((pin) => Math.round(pin.top)))
        const inside = pins.every((pin) => pin.left >= bar.left && pin.right <= bar.right && pin.top >= bar.top && pin.bottom <= bar.bottom)
        return { pins: pins.length, rows: rows.size, inside, width: bar.width, height: bar.height }
      })
      const scanColumn = await page.evaluate(SCAN, { root: FLOAT, touch: false })
      const columnBox = await boundsOf(page)
      kit.expect(column.pins === 12 && column.rows === 6 && column.inside && columnBox.inside && scanColumn.pairs.length === 0, `${name}: P6-14 ${size.label} px: in a column bar the 12 pins stack in 6 rows, inside the bar and the window`, JSON.stringify({ column, columnBox, pairs: scanColumn.pairs }))
      await shot(page, `polish6-03-float-pins-column-${size.label}`)
      await page.click(`${FLOAT} [data-action="floating-fold"]`)
      await page.waitForTimeout(200)
      const folded = await pinColorsOf(page, FLOAT)
      kit.expect(folded.length === 0 && (await boundsOf(page)).inside, `${name}: P6-15 ${size.label} px: a folded bar shows no pin`, `${folded.length} pins visible`)
      await shot(page, `polish6-04-float-folded-${size.label}`)
      await page.click(`${FLOAT} [data-action="floating-unfold"]`)
    }
    kit.expect(errors.length === 0, `${name}: P6-16 no page error in the floating bar steps`, errors.join(" | "))
  } finally {
    await context.close()
  }
}

// ---- Line 4: a diagram id in Recent is data of the user --------------------------------------

const GHOST = "diagram:MacOne|/Users/one/project|board"

// The page starts with no hub and no copy of the diagram list. A diagram id in Recent must stay
// when a PDF opens, because the list that proves the diagram is not here yet (Q-A 2:8.7 line 1).
// The steps of the list itself, with a real list, are 19a to 19h of the diagrams check.
export async function checkRecentDiagramKept(name, parent, kit) {
  // The seed runs at each load, so it writes only while the key is empty.
  const seed = `if (localStorage.getItem("x-pdf.recent") === null) localStorage.setItem("x-pdf.recent", ${JSON.stringify(JSON.stringify([GHOST]))})`
  const { context } = await offlineContext(parent, { width: 820, height: 1180 }, seed)
  const page = await context.newPage()
  try {
    await page.goto(parent.url().split("#")[0])
    await page.waitForSelector("body[data-ready='1']")
    await page.waitForSelector(".list-bar", { state: "visible" })
    const before = await page.evaluate(() => JSON.parse(localStorage.getItem("x-pdf.recent") ?? "[]"))
    const shown = await page.locator(".recent").count()
    await openToolPdf(name, page, kit, `polish6-recent-${name}`, ["Recent keeps a diagram"], 1)
    const after = await page.evaluate(() => JSON.parse(localStorage.getItem("x-pdf.recent") ?? "[]"))
    kit.expect(before.length === 1 && before[0] === GHOST && shown === 0 && after.length === 2 && after[1] === GHOST, `${name}: P6-17 a diagram id stays in Recent when a PDF opens before the diagram list is here, and shows no row`, JSON.stringify({ before, shown, after }))
    await page.reload()
    await page.waitForSelector("body[data-ready='1']")
    const reloaded = await page.evaluate(() => JSON.parse(localStorage.getItem("x-pdf.recent") ?? "[]"))
    kit.expect(reloaded.length === 2 && reloaded[1] === GHOST, `${name}: P6-18 the diagram id is still saved after a reload with no hub`, JSON.stringify(reloaded))
  } finally {
    await context.close()
  }
}

export async function checkPolish6(name, parent, shot, kit) {
  await checkWriteRetry(name, parent, kit)
  await checkFloatingBar(name, parent, shot, kit)
  await checkRecentDiagramKept(name, parent, kit)
  await checkListLook(name, parent, shot, kit, offlineContext)
  await checkZoomJump(name, parent, kit, offlineContext)
}
