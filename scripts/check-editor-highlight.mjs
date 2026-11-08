// The browser steps for the highlighter (unit 3.1, parts A2 and A3): the
// highlight is a background that never hides the text, and a hold of the pen
// makes the stroke wider. check-editor-text.mjs runs them once for each browser.
//
// All input is synthetic Pointer Events of type "pen" (the stylus of the iPads).

import { makeTestPdf } from "../packages/editor/make-test-pdf.mjs"

export async function checkHighlight(name, page, shot, kit) {
  const { expect, isShown, dragPage, pageIds } = kit
  const row = (fileName) => `.row.file[data-name="${fileName}"]`

  // The pixels of a screenshot at some client points. WHY a screenshot: only the
  // browser composes the CSS multiply. A canvas read would not show it.
  const screenPixels = async (points) => {
    const png = await page.screenshot()
    return page.evaluate(
      async ({ b64, points }) => {
        const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
        const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }))
        const canvas = document.createElement("canvas")
        canvas.width = bitmap.width
        canvas.height = bitmap.height
        const ctx = canvas.getContext("2d", { willReadFrequently: true })
        ctx.drawImage(bitmap, 0, 0)
        const k = bitmap.width / window.innerWidth
        const out = points.map(([x, y]) => Array.from(ctx.getImageData(Math.round(x * k), Math.round(y * k), 1, 1).data))
        canvas.width = 0
        canvas.height = 0
        return out
      },
      { b64: png.toString("base64"), points },
    )
  }

  // The first line of text on page 1: the box of its dark pixels in canvas px,
  // one very dark pixel and one white pixel of the same row band.
  const firstLine = () =>
    page.evaluate(() => {
      const canvas = document.querySelector('.page[data-page="1"] canvas.page-pdf')
      const data = window.readPixels(canvas)
      const w = canvas.width
      const dark = (x, y) => data[(y * w + x) * 4] < 100
      let top = -1
      let bottom = -1
      for (let y = 0; y < canvas.height; y++) {
        let any = false
        for (let x = 0; x < w && !any; x++) any = dark(x, y)
        if (any && top < 0) top = y
        if (!any && top >= 0) {
          bottom = y - 1
          break
        }
      }
      let left = w
      let right = 0
      for (let y = top; y <= bottom; y++) for (let x = 0; x < w; x++) if (dark(x, y)) (left = Math.min(left, x)), (right = Math.max(right, x))
      const mid = Math.round((top + bottom) / 2)
      // A very dark pixel close to the middle row: the stem of a letter.
      let text = null
      for (let d = 0; d <= 3 && !text; d++)
        for (const y of [mid - d, mid + d])
          for (let x = left; x <= right && !text; x++) if (data[(y * w + x) * 4] < 12 && data[(y * w + x + 1) * 4] < 12) text = [x, y]
      // A white pixel on the middle row, between two letters.
      let gap = null
      for (let x = left + 40; x <= right - 40 && !gap; x++) {
        let white = true
        for (let k = -3; k <= 3 && white; k++) for (const y of [mid - 2, mid, mid + 2]) if (data[(y * w + x + k) * 4] < 250) white = false
        if (white) gap = [x, mid]
      }
      const rect = canvas.getBoundingClientRect()
      const toClient = ([x, y]) => [rect.left + (x / canvas.width) * rect.width, rect.top + (y / canvas.height) * rect.height]
      return { left, right, mid, width: canvas.width, height: canvas.height, text: text && toClient(text), gap: gap && toClient(gap), id: canvas.parentElement.dataset.pageId, scale: canvas.width / 612 }
    })

  // One pen stroke that rests `holdMs` at its start, then moves right.
  const holdStroke = (fromFraction, toFraction, holdMs, pointerId) =>
    page.evaluate(
      async ({ fromFraction, toFraction, holdMs, pointerId }) => {
        const scroller = document.querySelector(".scroller")
        const rect = document.querySelector('.page[data-page="1"]').getBoundingClientRect()
        const at = (f) => [rect.left + rect.width * f[0], rect.top + rect.height * f[1]]
        const fire = (type, [x, y]) => scroller.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId, pointerType: "pen", isPrimary: true, clientX: x, clientY: y, width: 1, height: 1, button: 0, buttons: type === "pointerup" ? 0 : 1, pressure: type === "pointerup" ? 0 : 0.5 }))
        fire("pointerdown", at(fromFraction))
        let live = 0
        const start = Date.now()
        while (Date.now() - start < holdMs) {
          await new Promise((r) => setTimeout(r, 100))
          // A small shake inside 4 px must not end the hold.
          const [x, y] = at(fromFraction)
          fire("pointermove", [x + (Date.now() % 2), y + (Date.now() % 3) - 1])
          live = Math.max(live, document.querySelector("canvas.live-hl")?.width ?? 0)
        }
        for (let i = 1; i <= 12; i++) {
          await new Promise((r) => setTimeout(r, 8))
          fire("pointermove", at([fromFraction[0] + ((toFraction[0] - fromFraction[0]) * i) / 12, fromFraction[1]]))
        }
        fire("pointerup", at(toFraction))
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
        return live
      },
      { fromFraction, toFraction, holdMs, pointerId },
    )

  // The thickness of the highlight at a page fraction, in canvas px: the rows
  // with ink in that column of the highlight canvas.
  const thickness = (fx, fy) =>
    page.evaluate(
      ([fx, fy]) => {
        const canvas = document.querySelector('.page[data-page="1"] canvas.page-hl')
        if (!canvas || canvas.width === 0) return 0
        const data = window.readPixels(canvas)
        const x = Math.round(fx * canvas.width)
        const mid = Math.round(fy * canvas.height)
        let count = 0
        for (let y = Math.max(0, mid - 80); y < Math.min(canvas.height, mid + 80); y++) if (data[(y * canvas.width + x) * 4 + 3] > 0) count += 1
        return count
      },
      [fx, fy],
    )

  // ---- Setup ---------------------------------------------------------------
  if (!(await isShown(page, ".list-bar"))) {
    await page.click('[data-action="back"]')
    await page.waitForSelector(".list-bar", { state: "visible" })
  }
  await page.setViewportSize({ width: 820, height: 1180 })
  const buffer = makeTestPdf({ pages: [{ lines: ["Highlight these words today", "Second line of the page"] }] })
  await page.setInputFiles("input.file-input", { name: "highlight-pdf.pdf", mimeType: "application/pdf", buffer })
  await page.waitForSelector(row("highlight-pdf"))
  await page.click(`${row("highlight-pdf")} .row-main`)
  await page.waitForSelector('.page[data-page="1"][data-rendered="1"]', { timeout: 20_000 })
  await page.waitForTimeout(400)
  const [pageId] = await pageIds(page)
  // WHY: the panels and the tool picks stay from earlier steps. The panels would
  // cover the page. The slider width is the one that the strokes must have.
  for (const [panel, action] of [[".side-panel", "side-panel"], [".tool-panel", "tool-panel"]]) {
    if (await isShown(page, panel)) await page.click(`[data-action="${action}"]`)
  }
  await page.waitForTimeout(300)
  await page.click('[data-tool="highlighter"]')
  const slider = await page.evaluate(() => Number(document.querySelector('[data-action="size"]')?.dataset.value))

  // ---- 1. Highlights sit behind the text ----------------------------------------
  const line = await firstLine()
  expect(!!line.text && !!line.gap, `${name}: H1a the test finds a dark letter pixel and a white pixel in the first line`, JSON.stringify({ text: line.text, gap: line.gap }))
  const before = await screenPixels([line.text, line.gap])
  const fy = line.mid / line.height
  for (const id of [11, 12]) await dragPage(page, pageId, { pointerType: "pen", pointerId: id, from: [(line.left - 12) / line.width, fy], to: [(line.right + 12) / line.width, fy], steps: 30 })
  await page.waitForTimeout(300)
  const after = await screenPixels([line.text, line.gap])
  const letter = after[0].slice(0, 3)
  const paper = after[1].slice(0, 3)
  expect(Math.max(...before[0].slice(0, 3)) < 40, `${name}: H1b the letter pixel is black before the highlight`, `rgb ${before[0].slice(0, 3)}`)
  expect(Math.max(...letter) < 80, `${name}: H1c the letter under two highlights stays dark`, `rgb ${letter}`)
  expect(Math.min(...paper) < 215 && Math.min(...before[1].slice(0, 3)) >= 250, `${name}: H1d the highlight tints the white paper next to the letter`, `before ${before[1].slice(0, 3)}, after ${paper}`)
  await shot(page, "text-highlight-multiply")

  // ---- 2. Hold to grow ---------------------------------------------------------
  const unit = line.scale
  const live = await holdStroke([0.2, 0.62], [0.55, 0.62], 2500, 21)
  await dragPage(page, pageId, { pointerType: "pen", pointerId: 22, from: [0.2, 0.72], to: [0.55, 0.72], steps: 20 })
  await page.waitForTimeout(300)
  const grown = await thickness(0.45, 0.62)
  const normal = await thickness(0.45, 0.72)
  expect(live > 0, `${name}: H2a the live highlight canvas holds the dot while the pen rests`, `live canvas width ${live}`)
  expect(grown > normal * 1.4, `${name}: H2b a hold of 2.5 s makes a wider stroke`, `held ${grown} px, normal ${normal} px`)
  expect(Math.abs(normal - slider * unit) <= 3, `${name}: H2c the next stroke has the slider width again`, `normal ${normal} px, slider ${slider} units = ${(slider * unit).toFixed(1)} px`)
  const strokes2 = await page.evaluate(() => Number(document.querySelector('.page[data-page="1"]')?.dataset.strokes ?? -1))
  expect(strokes2 === 4, `${name}: H2d the page holds the four highlighter strokes`, `strokes ${strokes2}`)
  const liveGone = await page.evaluate(() => (document.querySelector("canvas.live-hl")?.width ?? 0) === 0)
  expect(liveGone, `${name}: H2e the live highlight canvas gives its memory back after pen up`)
  await page.click('[data-action="back"]')
  await page.waitForSelector(".list-bar", { state: "visible" })
}
