import { probe } from "./check-editor-diagrams.mjs"
import { alive, client, clientPath, hands, pickPin, pickTool, settle, strokeHold, view } from "./check-editor-diagram-tools-kit.mjs"
import { INIT, SIZES, addPdf, editorCanvas, openPage, openPdf, pictureOf, referenceShot, reportsOnHub, sleep, toastText, waitFor } from "./check-editor-visual-issues-kit.mjs"

// The steps P12-1 to P12-8 of unit 4.12 part D (Q-A 2:12.6, Q-A 2:10.3 line 3): the picture of a
// visual issue shows the PDF text and the ink as on the screen. The unit 4.11 steps took the area
// at the bottom right of page 1, which holds no text and no ink. A picture with no page canvas
// still passed them (a plain white page, Q-A 2:12.6).
//
// What this does, at 1024 x 736 and 1590 x 1160:
// - It opens a PDF with 40 pages with text and scrolls to page 3.
// - It draws pen ink, a highlighter stroke and a pen box that snaps (hold to shape) on page 3.
// - It takes a screenshot of the page area. That is the reference of what the user sees.
// - It takes the picture with the round button.
// - It counts the ink pixels and the text pixels of both. The picture must hold most of them.
//
// WHY counts and not a mean difference: a plain white page differs little from a page with a few
// lines of text and ink. A count of the pixels of the ink color and of the text color does not.

// WHY a patch of fetch: the lines of the client log go to the hub. The check reads them in the page.
export const LOG_CATCHER = `
  window.__logLines = []
  const originalFetch = window.fetch
  window.fetch = function (input, init) {
    try {
      const url = typeof input === "string" ? input : input.url
      if (/\\/log$/.test(url) && init && typeof init.body === "string") window.__logLines.push(...(JSON.parse(init.body).lines ?? []))
    } catch {}
    return originalFetch.apply(this, arguments)
  }
`

// A stroke with synthetic Pointer Events on the scroller, as in check-editor-shape-resize.mjs.
// `holdMs` waits before the pen goes up (hold to shape).
async function strokeOn(page, points, { pointerType = "pen", pointerId = 81, stepMs = 8, holdMs = 0 } = {}) {
  await page.evaluate(
    async ({ points, pointerType, pointerId, stepMs, holdMs }) => {
      const scroller = document.querySelector(".scroller")
      const fire = (type, [x, y]) => scroller.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId, pointerType, isPrimary: true, clientX: x, clientY: y, width: 1, height: 1, button: 0, buttons: type === "pointerup" ? 0 : 1, pressure: type === "pointerup" ? 0 : 0.5 }))
      fire("pointerdown", points[0])
      for (const point of points.slice(1)) {
        await new Promise((resolve) => setTimeout(resolve, stepMs))
        fire("pointermove", point)
      }
      if (holdMs > 0) await new Promise((resolve) => setTimeout(resolve, holdMs))
      fire("pointerup", points[points.length - 1])
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    },
    { points, pointerType, pointerId, stepMs, holdMs },
  )
}

// A path with extra points between the corners, so the pen sends many points.
const dense = (corners, step = 8) =>
  corners.flatMap(([x, y], i) => {
    if (i === 0) return [[x, y]]
    const [px, py] = corners[i - 1]
    const n = Math.max(1, Math.ceil(Math.hypot(x - px, y - py) / step))
    return Array.from({ length: n }, (_, k) => [px + ((x - px) * (k + 1)) / n, py + ((y - py) * (k + 1)) / n])
  })

// The pixels of a picture (the editor canvas) and of a screenshot, counted by color.
// - ink: a saturated pixel (the pen colors and the highlighter are saturated, the text is not).
// - text: a dark pixel with no color (the PDF text).
// WHY the screenshot goes through a canvas of the size of the picture: both count the same grid.
// `penColor` (for example "#e03131") adds `pen`: the pixels near that color. A diagram has boxes with fills,
// so the pen color tells its ink from them.
export const countColors = (page, shotBuffer, penColor = null) =>
  page.evaluate(async ({ base64, penColor }) => {
    const pen = penColor ? [1, 3, 5].map((i) => parseInt(penColor.slice(i, i + 2), 16)) : null
    const canvas = document.querySelector("dialog.issue-editor canvas")
    const image = new Image()
    image.src = `data:image/png;base64,${base64}`
    await image.decode()
    const count = (data) => {
      let ink = 0
      let text = 0
      let near = 0
      for (let i = 0; i < data.length; i += 4) {
        const max = Math.max(data[i], data[i + 1], data[i + 2])
        const min = Math.min(data[i], data[i + 1], data[i + 2])
        if (max - min >= 60) ink += 1
        else if (max < 120) text += 1
        if (pen && Math.hypot(data[i] - pen[0], data[i + 1] - pen[1], data[i + 2] - pen[2]) < 70) near += 1
      }
      return { ink, text, pen: near, total: data.length / 4 }
    }
    const copy = document.createElement("canvas")
    copy.width = canvas.width
    copy.height = canvas.height
    const context = copy.getContext("2d")
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    const reference = count(context.getImageData(0, 0, canvas.width, canvas.height).data)
    const picture = count(canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data)
    return { picture, reference }
  }, { base64: shotBuffer.toString("base64"), penColor })

// The lines of kind "issue-capture" that the page sent to the hub.
export async function captureLines(page, count, timeout = 12_000) {
  const read = () => page.evaluate(() => window.__logLines.filter((line) => line.kind === "issue-capture").map((line) => line.text))
  await waitFor(async () => (await read()).length >= count, timeout)
  return read()
}

async function pdfPicture(name, browser, ctx, size, problems) {
  const { expect, base, shotFile } = ctx
  const sizeText = `${size.width}x${size.height}`
  const { context, page } = await openPage(browser, base, size, problems, { init: INIT + LOG_CATCHER })
  try {
    const title = `Ink picture ${sizeText}`
    await addPdf(page, title, 40)
    await openPdf(page, title)

    // Scroll to page 3. WHY: the page is under other pages in the column, and the picture must
    // cope with a scrolled box (Q-A 2:12.6).
    await page.evaluate(() => document.querySelector('.page[data-page="3"]').scrollIntoView({ block: "start" }))
    await page.waitForSelector('.page[data-page="3"][data-rendered="1"]', { timeout: 30_000 })
    await sleep(900)
    const visible = await page.evaluate(() => {
      const p = document.querySelector('.page[data-page="3"]').getBoundingClientRect()
      const s = document.querySelector(".scroller").getBoundingClientRect()
      const left = Math.max(p.left, s.left)
      const top = Math.max(p.top, s.top)
      return { x: left, y: top, w: Math.min(p.right, s.right) - left, h: Math.min(p.bottom, s.bottom) - top }
    })
    const at = (fx, fy) => [visible.x + visible.w * fx, visible.y + visible.h * fy]

    // The pen and the highlighter keep the color of the app. A pin with a strong color gives the ink a color
    // that the text does not have.
    await page.click('.view-bar [data-tool="pen"]')
    const pins = await page.$$eval(".view-bar .pin", (nodes) => nodes.filter((n) => n.getClientRects().length > 0).map((n) => n.dataset.color))
    const strong = pins.find((color) => {
      const v = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16))
      return Math.max(...v) - Math.min(...v) >= 120
    })
    if (strong) await page.click(`.view-bar .pin[data-color="${strong}"]`)

    // Ink: a pen line with turns, a highlighter stroke, and a rough box that snaps.
    await strokeOn(page, dense([at(0.2, 0.42), at(0.45, 0.5), at(0.3, 0.58), at(0.8, 0.46)], 8), { pointerId: 81 })
    await page.click('.view-bar [data-tool="highlighter"]')
    await strokeOn(page, dense([at(0.15, 0.68), at(0.85, 0.68)], 8), { pointerId: 82 })
    await page.click('.view-bar [data-tool="pen"]')
    await strokeOn(page, dense([at(0.3, 0.74), at(0.7, 0.74), at(0.7, 0.92), at(0.3, 0.92), at(0.3, 0.75)], 8), { pointerId: 83, holdMs: 700 })
    const stroked = await waitFor(async () => (await page.evaluate(() => document.querySelector('.page[data-page="3"]').dataset.strokes)) === "3", 6000)
    const shapes = await page.evaluate(() => document.querySelector('.page[data-page="3"]').dataset.shapes ?? "")
    expect(stroked && /box/.test(shapes), `${name}: P12-1 the PDF page 3 of 40 holds a pen line, a highlighter stroke and a snapped box (${sizeText})`, `strokes ${await page.evaluate(() => document.querySelector('.page[data-page="3"]').dataset.strokes)}, shapes "${shapes}", pin ${strong}, visible ${JSON.stringify(visible)}`)
    await sleep(500)

    // The reference and the picture of the area of page 3.
    const area = { x: Math.round(visible.x), y: Math.round(visible.y), width: Math.floor(visible.w), height: Math.floor(visible.h) }
    const reference = await referenceShot(page, area)
    const started = Date.now()
    await pictureOf(page, area, "mouse", 90_000)
    const took = Date.now() - started
    const canvas = await editorCanvas(page)
    const { picture, reference: ref } = await countColors(page, reference)
    const file = shotFile(`visual-issues-20-ink-picture-${sizeText}`)
    await page.locator("dialog.issue-editor canvas").screenshot({ path: file })
    console.log(`      screenshot ${file}`)
    await page.screenshot({ path: shotFile(`visual-issues-21-ink-screen-${sizeText}`) })

    expect(ref.ink >= 400 && ref.text >= 150, `${name}: P12-2 the screen of page 3 has ink and text to count (${sizeText})`, `screen: ink ${ref.ink}, text ${ref.text}, of ${ref.total} pixels, area ${JSON.stringify(area)}`)
    expect(picture.ink >= ref.ink * 0.6, `${name}: P12-3 the picture of page 3 shows the ink (pen, highlighter, box) as on the screen (${sizeText})`, `ink pixels: picture ${picture.ink}, screen ${ref.ink}`)
    expect(picture.text >= ref.text * 0.6, `${name}: P12-4 the picture of page 3 shows the PDF text as on the screen (${sizeText})`, `text pixels: picture ${picture.text}, screen ${ref.text}`)
    expect(Math.abs(canvas.width - area.width) <= 1 && took < 30_000, `${name}: P12-5 the picture has the size of the area and takes under 30 s (${sizeText})`, `${canvas.width} x ${canvas.height} for ${area.width} x ${area.height}, ${took} ms`)

    // P12-6: one client log line for the capture, with the facts of the capture.
    const lines = await captureLines(page, 1)
    const line = lines[0] ?? ""
    expect(lines.length === 1 && /area=\d+x\d+/.test(line) && /canvases=\d+/.test(line) && /empty=\d+/.test(line) && /bytes=\d+/.test(line) && /ms=\d+/.test(line), `${name}: P12-6 the capture writes one client log line with the area, the canvases, the empty canvases, the bytes and the time (${sizeText})`, lines.join(" || ") || "no line")
    await page.click('dialog.issue-editor [data-action="issue-cancel"]')
    await page.waitForSelector("dialog.issue-editor", { state: "detached" })

    // P12-7 and P12-8: a canvas that gives no pixels (the iPad can refuse a big canvas). The copy is empty, or
    // toDataURL throws. The picture must still hold the ink and the text, the editor must open, and the
    // report must go to the hub (Q-A 2:12.6, part D line 4).
    await page.evaluate(() => {
      const original = HTMLCanvasElement.prototype.toDataURL
      HTMLCanvasElement.prototype.toDataURL = function (...args) {
        if (window.__failCopies && /page-(pdf|ink|hl)/.test(this.className) && this.width > 0) {
          if (window.__failCopies === "throw") throw new Error("canvas refused")
          return "data:,"
        }
        return original.apply(this, args)
      }
    })
    const hubData = ctx.kit.hubDataDir()
    for (const [mode, step] of [["empty", "P12-7"], ["throw", "P12-8"]]) {
      await page.evaluate((mode) => (window.__failCopies = mode), mode)
      await pictureOf(page, area, "mouse", 90_000)
      const counted = await countColors(page, reference)
      await page.locator("dialog.issue-editor canvas").screenshot({ path: shotFile(`visual-issues-22-ink-picture-${mode}-${sizeText}`) })
      const bad = await captureLines(page, mode === "empty" ? 2 : 3)
      const last = bad.at(-1) ?? ""
      const empty = Number(/empty=(\d+)/.exec(last)?.[1] ?? 0)
      const repaired = Number(/repaired=(\d+)/.exec(last)?.[1] ?? 0)
      expect(counted.picture.ink >= ref.ink * 0.6 && counted.picture.text >= ref.text * 0.6, `${name}: ${step} with ${mode === "empty" ? "empty" : "throwing"} canvas copies the picture still shows the ink and the text (${sizeText})`, `ink ${counted.picture.ink} of ${ref.ink}, text ${counted.picture.text} of ${ref.text}`)
      expect(empty >= 3 && repaired >= 3, `${step} the log line counts the empty copies and the canvases that were painted again (${sizeText})`.replace(/^/, `${name}: `), last)
      const before = reportsOnHub(hubData).length
      const comment = `Ink picture with ${mode} copies at ${sizeText}.`
      await page.fill('dialog.issue-editor [data-field="issue-comment"]', comment)
      await page.click('dialog.issue-editor [data-action="issue-send"]')
      await page.waitForSelector("dialog.issue-editor", { state: "detached", timeout: 20_000 })
      const sent = await waitFor(() => reportsOnHub(hubData).length === before + 1, 10_000)
      const stored = reportsOnHub(hubData).at(-1)
      // WHY 20,000 bytes: a plain white picture of this area is a few kB. The page with text and ink is over 50 kB.
      expect(sent && stored?.report.comment === comment && stored.report.picture.bytes > 20_000, `${name}: ${step} the report goes to the hub with a picture that holds the page (${sizeText})`, `toast "${await toastText(page)}", picture ${stored?.report.picture.bytes} bytes`)
    }
    await page.evaluate(() => (window.__failCopies = null))
  } finally {
    await context.close().catch(() => undefined)
  }
}

export async function checkIssuePicture(name, browser, ctx, problems) {
  for (const size of SIZES) await pdfPicture(name, browser, ctx, size, problems)
}

// ---- A diagram with pen ink ------------------------------------------------------------------

// P12-9 to P12-11: the same in a diagram (Q-A 2:12.6). `page` shows a diagram with the Board scene and no hand line.
// The steps draw two hand lines and a snapped pen box, take the picture of the area that holds them, and undo them.
export async function checkIssuePictureDiagram(name, page, ctx, sizeText) {
  const { expect, shotFile } = ctx
  const before = (await alive(page)).length
  const red = await pickPin(page, 1)
  await pickTool(page, "pen")
  const v = await view(page)
  // WHY the scene points: the Board scene has two boxes at y 100 to 170 and a text at y 220. The ink lies below them.
  await strokeHold(page, clientPath(v, dense([[80, 300], [200, 340], [120, 360], [300, 320]], 8)), { stepMs: 8 })
  await strokeHold(page, clientPath(v, dense([[80, 380], [300, 380]], 8)), { stepMs: 8 })
  await strokeHold(page, clientPath(v, dense([[340, 280], [500, 280], [500, 370], [340, 370], [340, 282]], 10)), { stepMs: 8, endHoldMs: 800 })
  await settle(page, 400)
  const made = (await alive(page)).length - before
  const handCount = (await hands(page)).length
  expect(handCount === 2 && made === 3, `${name}: P12-9 the diagram holds two pen lines and a snapped pen box (${sizeText})`, `hand lines ${handCount}, new elements ${made}`)

  const [areaX, areaY] = client(v, 60, 60)
  const area = { x: Math.round(areaX), y: Math.round(areaY), width: 480, height: 340 }
  const reference = await referenceShot(page, area)
  await pictureOf(page, area, "mouse", 60_000)
  const counted = await countColors(page, reference, red)
  await page.locator("dialog.issue-editor canvas").screenshot({ path: shotFile(`visual-issues-23-ink-picture-diagram-${sizeText}`) })
  expect(counted.reference.pen >= 300, `${name}: P12-10 the screen of the diagram has pen ink to count (${sizeText})`, `screen: pen ${counted.reference.pen}, ink ${counted.reference.ink}, text ${counted.reference.text}`)
  expect(counted.picture.pen >= counted.reference.pen * 0.6 && counted.picture.ink >= counted.reference.ink * 0.6 && counted.picture.text >= counted.reference.text * 0.5, `${name}: P12-10 the picture of the diagram shows the pen ink, the boxes and the text as on the screen (${sizeText})`, `pen ${counted.picture.pen} of ${counted.reference.pen}, ink ${counted.picture.ink} of ${counted.reference.ink}, text ${counted.picture.text} of ${counted.reference.text}`)
  const lines = await captureLines(page, 2)
  const line = lines.at(-1) ?? ""
  expect(/area=\d+x\d+ canvases=\d+ empty=\d+ repaired=\d+ svg=\d+ bytes=\d+/.test(line), `${name}: P12-11 the capture of a diagram writes its client log line (${sizeText})`, line || "no line")
  await page.click('dialog.issue-editor [data-action="issue-cancel"]')
  await page.waitForSelector("dialog.issue-editor", { state: "detached" })

  // Back to the scene of the Board: the next steps expect no hand line.
  for (let i = 0; i < 6 && (await alive(page)).length > before; i += 1) {
    await probe(page, "d.undo()")
    await settle(page, 300)
  }
  expect((await alive(page)).length === before && (await hands(page)).length === 0, `${name}: P12-11 undo takes the pen ink away again (${sizeText})`)
}
