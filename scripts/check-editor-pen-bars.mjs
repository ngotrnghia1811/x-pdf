import { penTap } from "./check-editor-pen-tap.mjs"
import { offlineContext } from "./check-editor-polish6.mjs"
import { openToolPdf } from "./check-editor-textbox.mjs"

// The steps of unit 4.11 part 1, line 1 to 3 (Q-A 2:10.2): a pen tap on a bar button.
// X_PDF_CHECK_ONLY=pen-bars runs them alone.
// - P11-1: the floating bar, pen taps with NO click (as an iPad stylus may send).
// - P11-2: the color picker and the size popup of the floating bar.
// - P11-3: a click after the pen up runs the button once.
// - P11-4: a pen hold on a pin removes it and does not pick it.
// - P11-5: one log line for each pen tap, with the button and the click.
// - P11-6: the top bar and its popups.
// The diagram steps are in check-editor-visual-issues.mjs (P11-7), where a diagram is open.
//
// WHY no click: the old code ran a button only at click. A synthetic pen sequence with no
// click then did nothing, so these steps fail on the code of unit 4.10 (fc26d64).

const FLOAT = ".floating-toolbar"
const TOP = ".view-bar"

const strokes = (page, n = 1) => page.evaluate((n) => Number(document.querySelector(`.page[data-page="${n}"]`)?.dataset.strokes ?? -1), n)
const scrollTopOf = (page) => page.evaluate(() => document.querySelector(".scroller").scrollTop)
const activeTool = (page) => page.evaluate(() => document.querySelector(".pdf-view")?.dataset.activeTool)
const pinColorsOf = (page, root) => page.$$eval(`${root} .pin`, (pins) => pins.filter((pin) => pin.getClientRects().length > 0).map((pin) => pin.dataset.color))
const swatchOf = (page, root) => page.$eval(`${root} [data-action="color"]`, (el) => el.style.getPropertyValue("--swatch"))
const pickerCount = (page) => page.locator(".color-picker").count()
const sizeValue = (page, root) => page.$eval(`${root} [data-action="size"]`, (el) => Number(el.dataset.value)).catch(() => -1)

async function waitFor(check, timeout = 12_000) {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    if (await check()) return true
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  return false
}

// A tapper that counts the taps and keeps the failures.
export function makeTapper(page, { click = false, stylusTouch = false, pointerId = 730 } = {}) {
  const state = { failed: [], taps: [] }
  const tap = async (label, selector, ok, extra = {}) => {
    const result = await penTap(page, selector, { click, stylusTouch, pointerId, ...extra })
    if (!result.found) return state.failed.push(`${label} missing`)
    if (result.covered) return state.failed.push(`${label} covered`)
    state.taps.push({ label, click })
    if (!(await waitFor(ok, 1500))) state.failed.push(`${label} did nothing`)
  }
  return { tap, state }
}

const toolIs = (page, root, tool) => async () => (await activeTool(page)) === tool && (await page.getAttribute(`${root} [data-tool="${tool}"]`, "aria-pressed")) === "true"

// Waits for the pen-tap lines of the hub log. The page sends a batch every 5 s.
async function waitLines(logs, count, timeout = 15_000) {
  await waitFor(() => logs.filter((line) => line.kind === "pen-tap").length >= count, timeout)
  return logs.filter((line) => line.kind === "pen-tap").map((line) => line.text.split(" | ")[0])
}

export async function checkPenBars(name, parent, shot, kit) {
  const init = `if (!localStorage.getItem("x-pdf.floating-toolbar")) localStorage.setItem("x-pdf.floating-toolbar", JSON.stringify({ enabled: true, x: 0.5, y: 0.02 }))`
  const { context, logs } = await offlineContext(parent, { width: 1024, height: 736 }, init)
  const page = await context.newPage()
  const errors = []
  page.on("pageerror", (error) => errors.push(error.message))
  try {
    await page.goto(parent.url().split("#")[0])
    await page.waitForSelector("body[data-ready='1']")
    await page.waitForSelector(".list-bar", { state: "visible" })
    await openToolPdf(name, page, kit, `unit411-bars-${name}`, ["Pen taps on bars", "Second line"], 1)
    await page.setViewportSize({ width: 1024, height: 736 })
    await page.waitForSelector(`${FLOAT}:visible`)
    await kit.drag(page, { pointerType: "pen", pointerId: 21, from: [0.2, 0.3], to: [0.8, 0.3] })
    kit.expect(await waitFor(async () => (await strokes(page)) === 1, 3000), `${name}: P11-0 setup: one stroke on page 1`, `strokes ${await strokes(page)}`)
    const top0 = await scrollTopOf(page)
    let expectedLines = 0
    let clickTaps = 0

    // P11-1: a pen tap with no click runs every button of the floating bar.
    for (const stylusTouch of [false, true]) {
      const { tap, state } = makeTapper(page, { stylusTouch })
      const pins = await pinColorsOf(page, FLOAT)
      await tap("highlighter", `${FLOAT} [data-tool="highlighter"]`, toolIs(page, FLOAT, "highlighter"))
      await tap("eraser", `${FLOAT} [data-tool="eraser"]`, toolIs(page, FLOAT, "eraser"))
      await tap("lasso", `${FLOAT} [data-tool="lasso"]`, toolIs(page, FLOAT, "lasso"))
      await tap("pen", `${FLOAT} [data-tool="pen"]`, toolIs(page, FLOAT, "pen"))
      await tap("undo", `${FLOAT} [data-action="undo"]`, async () => (await strokes(page)) === 0)
      await tap("redo", `${FLOAT} [data-action="redo"]`, async () => (await strokes(page)) === 1)
      const color = pins[stylusTouch ? 4 : 2]
      await tap("pin", `${FLOAT} .pin[data-color="${color}"]`, async () => (await page.getAttribute(`${FLOAT} .pin[data-color="${color}"]`, "aria-pressed")) === "true" && (await swatchOf(page, FLOAT)) === color)
      await tap("rotate", `${FLOAT} [data-action="floating-rotate"]`, async () => (await page.getAttribute(FLOAT, "data-vertical")) === "true")
      await tap("rotate back", `${FLOAT} [data-action="floating-rotate"]`, async () => (await page.getAttribute(FLOAT, "data-vertical")) === "false")
      await tap("fold", `${FLOAT} [data-action="floating-fold"]`, async () => (await page.getAttribute(FLOAT, "data-folded")) === "true")
      await tap("unfold", `${FLOAT} [data-action="floating-unfold"]`, async () => (await page.getAttribute(FLOAT, "data-folded")) === "false")
      expectedLines += state.taps.length
      const count = await strokes(page)
      kit.expect(state.failed.length === 0 && count === 1 && (await scrollTopOf(page)) === top0, `${name}: P11-1 a ${stylusTouch ? "pen with a stylus Touch" : "pen"} tap with NO click runs every floating button, and no stroke starts or scrolls`, JSON.stringify({ failed: state.failed, taps: state.taps.length, strokes: count }))
    }

    // P11-2: the popups of the floating bar. The color picker and the size popup.
    for (const stylusTouch of [false, true]) {
      const { tap, state } = makeTapper(page, { stylusTouch })
      await tap("color open", `${FLOAT} [data-action="color"]`, async () => (await pickerCount(page)) === 1)
      const cell = await page.evaluate(() => {
        const pinned = new Set([...document.querySelectorAll(".floating-toolbar .pin")].map((pin) => pin.dataset.color))
        return [...document.querySelectorAll(".color-cell")].map((c) => c.dataset.color).find((value) => !pinned.has(value))
      })
      await tap("color cell", `.color-picker .color-cell[data-color="${cell}"]`, async () => (await swatchOf(page, FLOAT)) === cell)
      const before = (await pinColorsOf(page, FLOAT)).length
      await shot(page, `visual-issues-01-pen-tap-picker${stylusTouch ? "-touch" : ""}`)
      await tap("pin button", `.color-picker [data-action="pin-color"]`, async () => (await pinColorsOf(page, FLOAT)).length === before + 1)
      await tap("color close", `${FLOAT} [data-action="color"]`, async () => (await pickerCount(page)) === 0)
      await tap("size open", `${FLOAT} [data-action="floating-size"]`, async () => (await page.locator(".floating-size-popup").count()) === 1)
      const size0 = await sizeValue(page, ".floating-size-popup")
      await tap("size plus", `.floating-size-popup [data-action="size-plus"]`, async () => (await sizeValue(page, ".floating-size-popup")) > size0)
      const size1 = await sizeValue(page, ".floating-size-popup")
      await tap("size minus", `.floating-size-popup [data-action="size-minus"]`, async () => (await sizeValue(page, ".floating-size-popup")) < size1)
      await tap("size close", `${FLOAT} [data-action="floating-size"]`, async () => (await page.locator(".floating-size-popup").count()) === 0)
      expectedLines += state.taps.length
      kit.expect(state.failed.length === 0, `${name}: P11-2 a ${stylusTouch ? "pen with a stylus Touch" : "pen"} tap with NO click works in the color picker (cell, Pin) and the size popup (+, -)`, JSON.stringify({ failed: state.failed, taps: state.taps.length }))
    }
    await shot(page, "visual-issues-02-pen-tap-floating-done")

    // P11-3: a click after the pen up runs the button once, not twice.
    {
      const { tap, state } = makeTapper(page, { click: true, pointerId: 731 })
      await tap("rotate with a click", `${FLOAT} [data-action="floating-rotate"]`, async () => (await page.getAttribute(FLOAT, "data-vertical")) === "true")
      const rotatedOnce = (await page.getAttribute(FLOAT, "data-vertical")) === "true"
      await page.waitForTimeout(200)
      const stillOnce = (await page.getAttribute(FLOAT, "data-vertical")) === "true"
      await tap("rotate back with a click", `${FLOAT} [data-action="floating-rotate"]`, async () => (await page.getAttribute(FLOAT, "data-vertical")) === "false")
      await tap("color open with a click", `${FLOAT} [data-action="color"]`, async () => (await pickerCount(page)) === 1)
      await page.waitForTimeout(200)
      const openOnce = (await pickerCount(page)) === 1
      await tap("color close with a click", `${FLOAT} [data-action="color"]`, async () => (await pickerCount(page)) === 0)
      await tap("size open with a click", `${FLOAT} [data-action="floating-size"]`, async () => (await page.locator(".floating-size-popup").count()) === 1)
      const size0 = await sizeValue(page, ".floating-size-popup")
      await tap("size plus with a click", `.floating-size-popup [data-action="size-plus"]`, async () => (await sizeValue(page, ".floating-size-popup")) > size0)
      await page.waitForTimeout(200)
      const size1 = await sizeValue(page, ".floating-size-popup")
      await tap("size close with a click", `${FLOAT} [data-action="floating-size"]`, async () => (await page.locator(".floating-size-popup").count()) === 0)
      expectedLines += state.taps.length
      clickTaps = state.taps.length
      kit.expect(state.failed.length === 0 && rotatedOnce && stillOnce && openOnce && size1 > size0, `${name}: P11-3 a click after the pen up is dropped: rotate, the picker and the size step each run once`, JSON.stringify({ failed: state.failed, rotatedOnce, stillOnce, openOnce, size: [size0, size1] }))
    }

    // P11-4: a pen hold of 0.75 s on a pin removes it, and does not pick it. No click comes.
    {
      const pins = await pinColorsOf(page, FLOAT)
      const current = await swatchOf(page, FLOAT)
      const victim = pins.find((color) => color !== current)
      await penTap(page, `${FLOAT} .pin[data-color="${victim}"]`, { holdMs: 750, pointerId: 741, click: false })
      const gone = await waitFor(async () => !(await pinColorsOf(page, FLOAT)).includes(victim), 2000)
      const same = (await swatchOf(page, FLOAT)) === current
      kit.expect(gone && same && victim !== current, `${name}: P11-4 a 0.75 s pen hold on a pin removes it, picks no color, and a pen hold is no tap`, JSON.stringify({ victim, current, gone, same }))
    }

    // P11-5: one log line for each pen tap, with the button and the click.
    const lines = await waitLines(logs, expectedLines)
    const shape = /^(floating-bar|color-picker|size-popup) [a-z-]+ click=(yes|no)$/
    const yes = lines.filter((text) => text.endsWith("click=yes")).length
    const none = lines.filter((text) => text.endsWith("click=no")).length
    kit.expect(lines.length === expectedLines && lines.every((text) => shape.test(text)) && yes === clickTaps && none === expectedLines - yes && lines.some((text) => text === "floating-bar undo click=no") && lines.some((text) => text === "color-picker pin-color click=no") && lines.some((text) => text === "size-popup size-plus click=no"), `${name}: P11-5 the hub log gets one pen-tap line for each tap, with the button and click=yes or click=no`, JSON.stringify({ expected: expectedLines, got: lines.length, yes, none, sample: lines.slice(0, 4) }))
    kit.expect(errors.length === 0, `${name}: P11-5b no page error in the floating bar steps`, errors.join(" | "))
  } finally {
    await context.close()
  }

  await checkTopBar(name, parent, shot, kit)
}

// ---- The top bar and its popups -------------------------------------------------------------

async function checkTopBar(name, parent, shot, kit) {
  // WHY the floating bar off: it lies over the middle of the top bar.
  const { context, logs } = await offlineContext(parent, { width: 1024, height: 736 }, `localStorage.setItem("x-pdf.floating-toolbar", JSON.stringify({ enabled: false, x: 0.5, y: 0.02 }))`)
  const page = await context.newPage()
  const errors = []
  page.on("pageerror", (error) => errors.push(error.message))
  try {
    await page.goto(parent.url().split("#")[0])
    await page.waitForSelector("body[data-ready='1']")
    await page.waitForSelector(".list-bar", { state: "visible" })
    await openToolPdf(name, page, kit, `unit411-top-${name}`, ["Pen taps on the top bar", "Second line"], 1)
    await page.setViewportSize({ width: 1024, height: 736 })
    await page.waitForSelector(`${TOP} [data-tool="pen"]:visible`)
    await kit.drag(page, { pointerType: "pen", pointerId: 22, from: [0.2, 0.3], to: [0.8, 0.3] })
    kit.expect(await waitFor(async () => (await strokes(page)) === 1, 3000), `${name}: P11-6a setup: one stroke on page 1`, `strokes ${await strokes(page)}`)
    const { tap, state } = makeTapper(page, { pointerId: 750 })
    await tap("highlighter", `${TOP} [data-tool="highlighter"]`, toolIs(page, TOP, "highlighter"))
    await tap("eraser", `${TOP} [data-tool="eraser"]`, toolIs(page, TOP, "eraser"))
    await tap("lasso", `${TOP} [data-tool="lasso"]`, toolIs(page, TOP, "lasso"))
    await tap("pen", `${TOP} [data-tool="pen"]`, toolIs(page, TOP, "pen"))
    await tap("undo", `${TOP} [data-action="undo"]`, async () => (await strokes(page)) === 0)
    await tap("redo", `${TOP} [data-action="redo"]`, async () => (await strokes(page)) === 1)
    const size0 = await sizeValue(page, TOP)
    await tap("size plus", `${TOP} [data-action="size-plus"]`, async () => (await sizeValue(page, TOP)) > size0)
    const size1 = await sizeValue(page, TOP)
    await tap("size minus", `${TOP} [data-action="size-minus"]`, async () => (await sizeValue(page, TOP)) < size1)
    await tap("color open", `${TOP} [data-action="color"]`, async () => (await pickerCount(page)) === 1)
    const cell = await page.evaluate(() => {
      const pinned = new Set([...document.querySelectorAll(".view-bar .pin")].map((pin) => pin.dataset.color))
      return [...document.querySelectorAll(".color-cell")].map((c) => c.dataset.color).find((value) => !pinned.has(value))
    })
    await tap("color cell", `.color-picker .color-cell[data-color="${cell}"]`, async () => (await swatchOf(page, TOP)) === cell)
    const pins0 = (await pinColorsOf(page, TOP)).length
    await tap("pin button", `.color-picker [data-action="pin-color"]`, async () => (await pinColorsOf(page, TOP)).length === pins0 + 1)
    await tap("color close", `${TOP} [data-action="color"]`, async () => (await pickerCount(page)) === 0)
    const first = (await pinColorsOf(page, TOP))[0]
    await tap("pin", `${TOP} .pin[data-color="${first}"]`, async () => (await swatchOf(page, TOP)) === first)
    await tap("side panel", `${TOP} [data-action="side-panel"]`, async () => (await page.getAttribute(`${TOP} [data-action="side-panel"]`, "aria-pressed")) === "true")
    await tap("side panel close", `${TOP} [data-action="side-panel"]`, async () => (await page.getAttribute(`${TOP} [data-action="side-panel"]`, "aria-pressed")) === "false")
    await tap("search", `${TOP} [data-action="tool-panel"]`, async () => (await page.getAttribute(`${TOP} [data-action="tool-panel"]`, "aria-pressed")) === "true")
    await tap("search close", `${TOP} [data-action="tool-panel"]`, async () => (await page.getAttribute(`${TOP} [data-action="tool-panel"]`, "aria-pressed")) === "false")
    await tap("fold", `${TOP} [data-action="fold-toolbar"]`, async () => (await page.getAttribute(`${TOP} [data-action="fold-toolbar"]`, "aria-pressed")) === "true")
    await tap("unfold", `${TOP} [data-action="fold-toolbar"]`, async () => (await page.getAttribute(`${TOP} [data-action="fold-toolbar"]`, "aria-pressed")) === "false")
    await tap("settings", `${TOP} [data-action="settings"]`, async () => (await page.locator("dialog.settings-dialog[open]").count()) === 1)
    await shot(page, "visual-issues-03-pen-tap-top-bar-settings")
    await page.keyboard.press("Escape")
    kit.expect(state.failed.length === 0 && (await strokes(page)) === 1, `${name}: P11-6 a pen tap with NO click runs the top bar buttons, its color picker and the cog`, JSON.stringify({ failed: state.failed, taps: state.taps.length }))
    const lines = await waitLines(logs, state.taps.length)
    kit.expect(lines.length === state.taps.length && lines.every((text) => /^(top-bar|color-picker) [a-z-]+ click=no$/.test(text)), `${name}: P11-6b the log has one line for each top bar tap`, JSON.stringify({ expected: state.taps.length, got: lines.length, sample: lines.slice(0, 3) }))
    kit.expect(errors.length === 0, `${name}: P11-6c no page error in the top bar steps`, errors.join(" | "))
  } finally {
    await context.close()
  }
}
