// The browser steps for the empty pages bug (unit 3.1, part A1): the retry note,
// the tap that renders a page again, the render watchdog, the client log in the
// hub, and the canvas budget. check-editor-text.mjs runs them once for each browser.
//
// WHY a forced fault: the real hang of the pdf.js worker only happens on an iPad
// under memory pressure. The page reads `window.__xPdfTest` (app/test-hooks.ts)
// and the steps set it to "fail" or "hang". Nothing else sets it.

import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { makeTestPdf } from "../packages/editor/make-test-pdf.mjs"

const PAGES = 30
const TOUCH_BUDGET = 64_000_000
const DESKTOP_BUDGET = 400_000_000

export async function checkRecovery(name, page, shot, kit) {
  const { expect, isShown, goToNumber, waitPageRendered, pdfNonWhite, hubDataDir } = kit
  const row = (fileName) => `.row.file[data-name="${fileName}"]`
  const setFault = (hooks) => page.evaluate((hooks) => { window.__xPdfTest = hooks }, hooks)
  const noteCount = () => page.evaluate(() => [...document.querySelectorAll(".page[data-failed='1'] .page-retry")].filter((n) => n.getClientRects().length > 0).length)
  const waitNote = (timeout = 15_000) =>
    page
      .waitForFunction(() => [...document.querySelectorAll(".page[data-failed='1'] .page-retry")].some((n) => n.getClientRects().length > 0), null, { timeout })
      .then(() => true)
      .catch(() => false)
  const logText = () => {
    const file = path.join(hubDataDir(), "logs", "client.log")
    return existsSync(file) ? readFileSync(file, "utf8") : ""
  }
  const waitLog = async (words, timeout = 25_000) => {
    const deadline = Date.now() + timeout
    while (Date.now() < deadline) {
      const text = logText()
      if (words.every((word) => text.includes(word))) return text
      await page.waitForTimeout(500)
    }
    return logText()
  }
  // The pixels of every canvas in the page, now.
  const canvasTotal = () => page.evaluate(() => [...document.querySelectorAll("canvas")].reduce((sum, c) => sum + c.width * c.height, 0))
  const touch = () => page.evaluate(() => navigator.maxTouchPoints > 0)

  // ---- Setup ---------------------------------------------------------------
  if (!(await isShown(page, ".list-bar"))) {
    await page.click('[data-action="back"]')
    await page.waitForSelector(".list-bar", { state: "visible" })
  }
  await page.setViewportSize({ width: 820, height: 1180 })
  const buffer = makeTestPdf({ pages: Array.from({ length: PAGES }, (_, i) => ({ lines: [`Recovery page ${i + 1}`, "Some text on the page"] })) })
  await page.setInputFiles("input.file-input", { name: "recovery-pdf.pdf", mimeType: "application/pdf", buffer })
  await page.waitForSelector(row("recovery-pdf"))
  await page.click(`${row("recovery-pdf")} .row-main`)
  await page.waitForSelector('.page[data-rendered="1"]', { timeout: 20_000 })
  await page.waitForTimeout(400)

  // ---- 1. A render that fails shows the note. A tap renders the page. -----------
  await setFault({ fault: "fail" })
  await goToNumber(page, 20)
  const shown1 = await waitNote()
  expect(shown1, `${name}: R1a a failed render shows the retry note on the page`, `notes ${await noteCount()}`)
  const text1 = await page.evaluate(() => document.querySelector(".page[data-failed='1'] .page-retry")?.textContent ?? "")
  expect(text1 === "Page did not load. Tap to try again.", `${name}: R1b the note says what to do`, text1)
  await shot(page, "page-retry-note")
  const failedId = await page.evaluate(() => document.querySelector(".page[data-failed='1']")?.dataset.pageId ?? "")
  await setFault({})
  await page.click(".page[data-failed='1'] .page-retry")
  await waitPageRendered(page, failedId)
  const ink1 = await pdfNonWhite(page, failedId)
  expect(ink1 > 100 && (await page.evaluate((id) => document.querySelector(`.page[data-page-id="${id}"]`)?.dataset.failed ?? "0", failedId)) !== "1", `${name}: R1c a tap on the note renders the page and removes the note`, `${ink1} non-white pixels`)

  // ---- 2. A render that hangs: the watchdog, the note and the hub log. ----------
  await setFault({ fault: "hang", renderTimeoutMs: 600 })
  await goToNumber(page, 10)
  const shown2 = await waitNote()
  expect(shown2, `${name}: R2a a render that hangs shows the retry note after the time limit`, `notes ${await noteCount()}`)
  const log2 = await waitLog(["render-timeout", "restart"])
  expect(log2.includes("render-timeout") && log2.includes("restart") && /\] render-timeout /.test(log2), `${name}: R2b the hub log holds the timeout and the restart`, log2.split("\n").slice(0, 3).join(" | ").slice(0, 300))
  expect(!/Recovery page|Some text on the page/.test(log2), `${name}: R2c the hub log holds no PDF text`)
  await setFault({})
  const stuck = await page.evaluate(() => document.querySelector(".page[data-failed='1']")?.dataset.pageId ?? "")
  await page.click(".page[data-failed='1'] .page-retry")
  await waitPageRendered(page, stuck)
  expect((await pdfNonWhite(page, stuck)) > 100, `${name}: R2d after the repair a tap renders the page again`)

  // ---- 3. 300 strokes on page 1, then every page renders under the budget. ------
  await goToNumber(page, 1)
  await page.click('[data-tool="pen"]')
  await page.evaluate(async () => {
    const scroller = document.querySelector(".scroller")
    const rect = document.querySelector('.page[data-page="1"]').getBoundingClientRect()
    const fire = (type, x, y) => scroller.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 93, pointerType: "pen", isPrimary: true, clientX: x, clientY: y, width: 1, height: 1, button: 0, buttons: type === "pointerup" ? 0 : 1, pressure: type === "pointerup" ? 0 : 0.5 }))
    for (let i = 0; i < 300; i++) {
      const x = rect.left + rect.width * (0.1 + 0.8 * ((i % 20) / 20))
      const y = rect.top + rect.height * (0.1 + 0.8 * (Math.floor(i / 20) / 15))
      fire("pointerdown", x, y)
      for (let k = 1; k <= 6; k++) fire("pointermove", x + k * 5, y + Math.sin(k + i) * 8)
      fire("pointerup", x + 30, y)
      if (i % 25 === 24) await new Promise((r) => setTimeout(r, 30))
    }
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
  })
  await page.waitForFunction(() => document.querySelector('.page[data-page="1"]')?.dataset.strokes === "300", null, { timeout: 15_000 }).catch(() => undefined)
  const strokes3 = await page.evaluate(() => Number(document.querySelector('.page[data-page="1"]')?.dataset.strokes ?? -1))
  expect(strokes3 === 300, `${name}: R3a page 1 holds 300 strokes`, `strokes ${strokes3}`)
  const limit = (await touch()) ? TOUCH_BUDGET : DESKTOP_BUDGET
  let peak = await canvasTotal()
  const missing = []
  for (let n = 1; n <= PAGES; n++) {
    await goToNumber(page, n)
    const ok = await page
      .waitForSelector(`.page[data-page="${n}"][data-rendered="1"]`, { timeout: 15_000 })
      .then(() => true)
      .catch(() => false)
    if (!ok) missing.push(n)
    peak = Math.max(peak, await canvasTotal())
  }
  expect(missing.length === 0, `${name}: R3b every page of the 30 pages renders when you go to it`, `not rendered: ${missing.join(", ")}`)
  expect(peak <= limit, `${name}: R3c the canvas pixels of the page stay under the budget`, `peak ${peak} px, limit ${limit} px`)
  // Back to page 1: the ink of the 300 strokes shows again after the long scroll.
  await goToNumber(page, 1)
  await page.waitForSelector('.page[data-page="1"][data-rendered="1"]', { timeout: 15_000 })
  const dark = await pdfNonWhite(page, await page.evaluate(() => document.querySelector('.page[data-page="1"]').dataset.pageId))
  expect(dark > 100, `${name}: R3d page 1 still shows its content after the scroll`, `${dark} non-white pixels`)
  await page.click('[data-action="back"]')
  await page.waitForSelector(".list-bar", { state: "visible" })
}
