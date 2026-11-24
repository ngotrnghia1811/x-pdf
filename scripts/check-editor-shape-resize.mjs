// The browser steps of unit 4.12 part A: resize a shape after hold to shape (Q-A 2:12.4).
// `X_PDF_CHECK_ONLY=shape-resize pnpm check:editor` runs them alone. check-editor.mjs runs them
// in the full check too, once for each browser. The steps in a diagram are in
// check-editor-shape-resize-diagram.mjs (they run with `X_PDF_CHECK_ONLY=diagram-tools`).
//
// All input is synthetic Pointer Events of type "pen" (the stylus of the iPads) or "mouse".
// The pen stays down between the snap and the lift, so the steps read the LIVE canvas (the
// canvas of the stroke in progress) before the lift and the ink canvas of the page after it.
// A shape is measured by the bounds of its pixels. The line has a width, so the bounds of
// a shape are larger than its geometry by the line width. The tolerances allow for that.

import { roughBox, roughEllipse, roughLine } from "./check-editor-lasso.mjs"
import { openToolPdf } from "./check-editor-textbox.mjs"
import { checkShapeMiss } from "./check-editor-shape-miss.mjs"

// The iPad mini 5 in landscape (Q-A 2:12.3, the sizes of the check of unit 4.11).
const VIEWPORT = { width: 1024, height: 736 }
// A hold of 1.3 times the 0.5 s of the page. WHY: the timer starts at the last move of more than 4 px.
const HOLD = 650

// ---- The pen ----------------------------------------------------------------------

// Pen down, the points, then a quiet time of `holdMs`. The pen stays down.
// WHY window.__sr: the next calls move and lift the same pen.
const penDown = (page, points, { pointerType = "pen", pointerId = 71, stepMs = 8, holdMs = HOLD } = {}) =>
  page.evaluate(
    async ({ points, pointerType, pointerId, stepMs, holdMs }) => {
      const scroller = document.querySelector(".scroller")
      const fire = (type, [x, y]) => scroller.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId, pointerType, isPrimary: true, clientX: x, clientY: y, width: 1, height: 1, button: 0, buttons: type === "pointerup" ? 0 : 1, pressure: type === "pointerup" ? 0 : 0.5 }))
      window.__sr = { fire, last: points[points.length - 1] }
      fire("pointerdown", points[0])
      for (let i = 1; i < points.length; i++) {
        await new Promise((r) => setTimeout(r, stepMs))
        fire("pointermove", points[i])
      }
      if (holdMs > 0) await new Promise((r) => setTimeout(r, holdMs))
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    },
    { points, pointerType, pointerId, stepMs, holdMs },
  )

// The pen that is down moves through the points.
const penMove = (page, points, stepMs = 8) =>
  page.evaluate(
    async ({ points, stepMs }) => {
      for (const point of points) {
        await new Promise((r) => setTimeout(r, stepMs))
        window.__sr.fire("pointermove", point)
        window.__sr.last = point
      }
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    },
    { points, stepMs },
  )

const penUp = (page) =>
  page.evaluate(async () => {
    window.__sr.fire("pointerup", window.__sr.last)
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
  })

// A straight run of `steps` points from one point to another.
const run = (from, to, steps = 10) => Array.from({ length: steps }, (_, i) => [from[0] + ((to[0] - from[0]) * (i + 1)) / steps, from[1] + ((to[1] - from[1]) * (i + 1)) / steps])
// The point that lies `factor` times as far from `center` as `point`.
const scaled = (center, point, factor) => [center[0] + (point[0] - center[0]) * factor, center[1] + (point[1] - center[1]) * factor]

// ---- Pixels -----------------------------------------------------------------------

// A function of the page: the bounds of the pixels with alpha above 100, in canvas px.
const installBounds = (page) =>
  page.evaluate(() => {
    // WHY a threshold: a highlighter has an alpha of about 0.4, which is 100 of 255.
    window.__srBounds = (canvas, minAlpha = 100) => {
      if (!canvas || canvas.width === 0) return null
      const data = window.readPixels(canvas)
      let minX = canvas.width
      let minY = canvas.height
      let maxX = -1
      let maxY = -1
      for (let y = 0; y < canvas.height; y++)
        for (let x = 0; x < canvas.width; x++)
          if (data[(y * canvas.width + x) * 4 + 3] > minAlpha) {
            if (x < minX) minX = x
            if (x > maxX) maxX = x
            if (y < minY) minY = y
            if (y > maxY) maxY = y
          }
      return maxX < 0 ? null : { minX, minY, maxX: maxX + 1, maxY: maxY + 1 }
    }
  })

const withSize = (b) => (b ? { ...b, w: b.right - b.left, h: b.bottom - b.top, cx: (b.left + b.right) / 2, cy: (b.top + b.bottom) / 2 } : null)

// The bounds of the live ink (the stroke in progress, or the live stroke of another device), in client px.
const liveBounds = async (page, selector = "canvas.live-ink:not(.local-ink)", minAlpha = 100) =>
  withSize(
    await page.evaluate(({ selector, minAlpha }) => {
      const canvas = document.querySelector(selector)
      const b = window.__srBounds(canvas, minAlpha)
      if (!b) return null
      const rect = canvas.getBoundingClientRect()
      const f = rect.width / canvas.width
      return { left: rect.left + b.minX * f, top: rect.top + b.minY * f, right: rect.left + b.maxX * f, bottom: rect.top + b.maxY * f }
    }, { selector, minAlpha }),
  )

// The bounds of the saved ink of a page (pen and highlighter), in client px.
const savedBounds = async (page, id) =>
  withSize(
    await page.evaluate((id) => {
      const canvas = window.inkCanvas(`.page[data-page-id="${id}"]`)
      const b = window.__srBounds(canvas)
      if (!b) return null
      const rect = document.querySelector(`.page[data-page-id="${id}"]`).getBoundingClientRect()
      return { left: rect.left + (b.minX / canvas.width) * rect.width, top: rect.top + (b.minY / canvas.height) * rect.height, right: rect.left + (b.maxX / canvas.width) * rect.width, bottom: rect.top + (b.maxY / canvas.height) * rect.height }
    }, id),
  )

const near = (a, b, tolerance) => Math.abs(a - b) <= tolerance
const fmt = (b) => (b ? `${b.w.toFixed(1)} x ${b.h.toFixed(1)} at (${b.cx.toFixed(1)}, ${b.cy.toFixed(1)})` : "none")

export async function checkShapeResize(name, page, shot, kit) {
  const { expect, pageIds, goToNumber, pageData, strokesOf } = kit
  const ids = await openToolPdf(name, page, kit, "shape-resize-pdf", ["Resize a shape", "Some text on the page"], 3)
  const [p1, p2, p3] = ids
  await page.setViewportSize(VIEWPORT)
  await page.click('[data-action="fit"]')
  await page.waitForTimeout(400)
  await installBounds(page)
  await page.click('[data-tool="pen"]')
  await page.waitForTimeout(200)

  const rectOf = (id) =>
    page.evaluate((id) => {
      const r = document.querySelector(`.page[data-page-id="${id}"]`).getBoundingClientRect()
      return { left: r.left, top: r.top, width: r.width, height: r.height }
    }, id)
  const onPage = (rect, points) => points.map(([x, y]) => [rect.left + x, rect.top + y])
  const shapesOf = async (id) => (await pageData(page, id, "shapes")) ?? ""
  const waitStrokes = (id, n) =>
    page
      .waitForFunction(([id, n]) => document.querySelector(`.page[data-page-id="${id}"]`)?.dataset.strokes === String(n), [id, n], { timeout: 4000 })
      .then(() => true)
      .catch(() => false)
  const tool = async (which) => {
    await page.click(`[data-tool="${which}"]`)
    await page.waitForTimeout(200)
  }
  // The page and the place of the shapes. The rough paths have the sizes of the lasso steps.
  const open = async (id, number) => {
    await goToNumber(page, number)
    await page.waitForTimeout(300)
    return rectOf(id)
  }
  const midY = 0.3

  // ---- SR-1 A square: grow, shrink, lift, undo ------------------------------------
  const r1 = await open(p1, 1)
  const W = r1.width
  const center1 = [r1.left + 0.4 * W, r1.top + midY * W]
  const square = onPage(r1, roughBox(12, 0.4 * W, midY * W, 0.2 * W, 0.2 * W))
  const strokes0 = await strokesOf(page, p1)
  await penDown(page, square)
  const snapped = await liveBounds(page)
  await shot(page, "shape-resize-01-square-snapped")
  const penAt = await page.evaluate(() => window.__sr.last)
  // Grow: the pen goes 1.5 times as far from the center as at the snap.
  await penMove(page, run(penAt, scaled(center1, penAt, 1.5), 12))
  const grown = await liveBounds(page)
  await shot(page, "shape-resize-02-square-grown")
  expect(
    snapped && grown && near(snapped.w / snapped.h, 1, 0.06) && near(grown.w / snapped.w, 1.5, 0.08) && near(grown.w / grown.h, snapped.w / snapped.h, 0.015) && near(grown.cx, snapped.cx, 4) && near(grown.cy, snapped.cy, 4),
    `${name}: SR-1a the pen grows a snapped square around its center and it stays a square`,
    `at the snap ${fmt(snapped)}, after the move to 1.5 times ${fmt(grown)}`,
  )
  await penMove(page, run(scaled(center1, penAt, 1.5), scaled(center1, penAt, 0.5), 16))
  const shrunk = await liveBounds(page)
  await shot(page, "shape-resize-03-square-shrunk")
  expect(
    shrunk && near(shrunk.w / snapped.w, 0.5, 0.1) && near(shrunk.w / shrunk.h, snapped.w / snapped.h, 0.03) && near(shrunk.cx, snapped.cx, 4) && near(shrunk.cy, snapped.cy, 4),
    `${name}: SR-1b the pen shrinks it to half around the same center`,
    `after the move to 0.5 times ${fmt(shrunk)}`,
  )
  await penUp(page)
  const lifted = await waitStrokes(p1, strokes0 + 1)
  const shapeAfter = await shapesOf(p1)
  const saved = await savedBounds(page, p1)
  expect(lifted && shapeAfter.split(",").pop() === "box" && saved && near(saved.w, shrunk.w, 5) && near(saved.h, shrunk.h, 5) && near(saved.cx, shrunk.cx, 4) && near(saved.cy, shrunk.cy, 4), `${name}: SR-1c the lift saves one box stroke at the size of the last live shape`, `strokes ${strokes0} to ${await strokesOf(page, p1)}, shapes "${shapeAfter}", saved ${fmt(saved)}, last live ${fmt(shrunk)}`)
  await shot(page, "shape-resize-04-square-saved")
  await page.click('[data-action="undo"]')
  await page.waitForTimeout(250)
  expect((await strokesOf(page, p1)) === strokes0 && !(await shapesOf(p1)).includes("box"), `${name}: SR-1d one undo takes the whole resized box away`, `strokes ${await strokesOf(page, p1)}, shapes "${await shapesOf(p1)}"`)

  // ---- SR-2 The dead zone and the latch ------------------------------------------------
  await penDown(page, square, { pointerId: 72 })
  const base2 = await liveBounds(page)
  const anchor = await page.evaluate(() => window.__sr.last)
  // A hand shake of 3 px around the place of the snap changes nothing.
  await penMove(page, [[anchor[0] - 1, anchor[1] - 1], [anchor[0] - 2, anchor[1] - 1], [anchor[0] - 2, anchor[1] - 2], [anchor[0] + 1, anchor[1] + 1], [anchor[0], anchor[1] - 3]])
  const shaken = await liveBounds(page)
  expect(base2 && shaken && near(shaken.w, base2.w, 0.6) && near(shaken.h, base2.h, 0.6) && near(shaken.cx, base2.cx, 0.6), `${name}: SR-2a a move of 3 px or less after the snap changes nothing`, `at the snap ${fmt(base2)}, after the shake ${fmt(shaken)}`)
  // A move of 12 px outward changes the shape.
  const out = scaled(center1, anchor, 1 + 12 / Math.hypot(anchor[0] - center1[0], anchor[1] - center1[1]))
  await penMove(page, run(anchor, out, 6))
  const moved = await liveBounds(page)
  expect(moved && moved.w > base2.w + 8, `${name}: SR-2b a move of 12 px outward grows the shape`, `after the move ${fmt(moved)}`)
  // The latch: back at the place of the snap, the shape has its first size again.
  await penMove(page, run(out, anchor, 6))
  const back = await liveBounds(page)
  expect(back && near(back.w, base2.w, 1.2) && near(back.h, base2.h, 1.2), `${name}: SR-2c with the pen back at the place of the snap the shape has its first size`, `back ${fmt(back)}, first ${fmt(base2)}`)
  await penUp(page)
  await waitStrokes(p1, strokes0 + 1)
  await page.click('[data-action="undo"]')
  await page.waitForTimeout(250)

  // ---- SR-3 A circle stays a circle, an oval keeps its ratio -------------------------------
  const r2 = await open(p2, 2)
  const W2 = r2.width
  const circleCenter = [r2.left + 0.3 * W2, r2.top + 0.28 * W2]
  const circle = onPage(r2, roughEllipse(13, 0.3 * W2, 0.28 * W2, 0.07 * W2, 0.07 * W2))
  const strokes2 = await strokesOf(page, p2)
  await penDown(page, circle, { pointerId: 73 })
  const circle0 = await liveBounds(page)
  const circlePen = await page.evaluate(() => window.__sr.last)
  await penMove(page, run(circlePen, scaled(circleCenter, circlePen, 1.6), 12))
  const circle1 = await liveBounds(page)
  await shot(page, "shape-resize-05-circle-grown")
  expect(circle0 && circle1 && near(circle0.w, circle0.h, 4) && near(circle1.w / circle0.w, 1.6, 0.1) && near(circle1.w / circle1.h, circle0.w / circle0.h, 0.02) && near(circle1.cx, circle0.cx, 4), `${name}: SR-3a a snapped circle grows and stays a circle`, `at the snap ${fmt(circle0)}, grown ${fmt(circle1)}`)
  await penUp(page)
  await waitStrokes(p2, strokes2 + 1)

  const ovalCenter = [r2.left + 0.7 * W2, r2.top + 0.3 * W2]
  const oval = onPage(r2, roughEllipse(14, 0.7 * W2, 0.3 * W2, 0.13 * W2, 0.06 * W2, 20))
  await penDown(page, oval, { pointerId: 74 })
  const oval0 = await liveBounds(page)
  const ovalPen = await page.evaluate(() => window.__sr.last)
  await penMove(page, run(ovalPen, scaled(ovalCenter, ovalPen, 0.6), 12))
  const oval1 = await liveBounds(page)
  await shot(page, "shape-resize-06-oval-shrunk")
  // WHY the ratio of the bounds: a uniform scale around the center keeps it, and a turned oval keeps its turn.
  expect(oval0 && oval1 && near(oval1.w / oval1.h, oval0.w / oval0.h, 0.1 * (oval0.w / oval0.h)) && near(oval1.w / oval0.w, 0.6, 0.08) && near(oval1.cx, oval0.cx, 4) && near(oval1.cy, oval0.cy, 4), `${name}: SR-3b a snapped oval at 20 degrees shrinks around its center and keeps its ratio and its turn`, `at the snap ${fmt(oval0)}, shrunk ${fmt(oval1)}`)
  await penUp(page)
  await waitStrokes(p2, strokes2 + 2)
  expect((await shapesOf(p2)).split(",").slice(-2).join(",") === "ellipse,ellipse", `${name}: SR-3c both are saved as ellipse strokes`, `shapes "${await shapesOf(p2)}"`)

  // ---- SR-4 A line: the start stays, the end follows the pen, the snap of 3 degrees stays ---------
  const lineA = [0.12 * W2, 0.48 * W2]
  const lineB = [0.5 * W2, 0.48 * W2 + 0.012 * W2]
  const strokes2b = await strokesOf(page, p2)
  await penDown(page, onPage(r2, roughLine(11, lineA, lineB, 40)), { pointerId: 75 })
  const line0 = await liveBounds(page)
  await shot(page, "shape-resize-07-line-snapped")
  const linePen = await page.evaluate(() => window.__sr.last)
  // To the right and a little up: within 3 degrees of flat, so the line is flat.
  await penMove(page, run(linePen, [linePen[0] + 0.12 * W2, linePen[1] - 0.004 * W2], 10))
  const line1 = await liveBounds(page)
  expect(line0 && line1 && near(line1.left, line0.left, 3) && near(line1.w - line0.w, 0.12 * W2, 8) && line1.h < 12, `${name}: SR-4a the start of a snapped line stays, the end follows the pen, and a line within 3 degrees is flat`, `at the snap ${fmt(line0)}, after the move ${fmt(line1)}`)
  // Up by 25 degrees: no snap, the line turns around its start.
  await penMove(page, run([linePen[0] + 0.12 * W2, linePen[1] - 0.004 * W2], [linePen[0] + 0.1 * W2, linePen[1] - 0.2 * W2], 10))
  const line2 = await liveBounds(page)
  await shot(page, "shape-resize-08-line-end-moved")
  expect(line2 && near(line2.left, line0.left, 3) && line2.h > 0.12 * W2, `${name}: SR-4b a line that the pen turns away from flat follows the pen and keeps its start`, `after the turn ${fmt(line2)}`)
  await penUp(page)
  await waitStrokes(p2, strokes2b + 1)
  expect((await shapesOf(p2)).split(",").pop() === "line", `${name}: SR-4c the lift saves a line stroke`, `shapes "${await shapesOf(p2)}"`)

  // ---- SR-5 The highlighter: a straight line that resizes the same way ------------------------------
  const r3 = await open(p3, 3)
  const W3 = r3.width
  await tool("highlighter")
  const strokes3 = await strokesOf(page, p3)
  const hlA = [0.15 * W3, 0.1 * W3]
  const hlB = [0.5 * W3, 0.1 * W3 + 0.006 * W3]
  await penDown(page, onPage(r3, roughLine(21, hlA, hlB, 40)), { pointerId: 76 })
  const hl0 = await liveBounds(page, "canvas.live-hl", 20)
  const hlPen = await page.evaluate(() => window.__sr.last)
  await penMove(page, run(hlPen, [hlPen[0] + 0.15 * W3, hlPen[1] - 0.003 * W3], 10))
  const hl1 = await liveBounds(page, "canvas.live-hl", 20)
  await penUp(page)
  await waitStrokes(p3, strokes3 + 1)
  expect(hl0 && hl1 && near(hl1.left, hl0.left, 3) && near(hl1.w - hl0.w, 0.15 * W3, 8) && (await shapesOf(p3)).split(",").pop() === "line", `${name}: SR-5 the highlighter line resizes like a pen line`, `at the snap ${fmt(hl0)}, after the move ${fmt(hl1)}, shapes "${await shapesOf(p3)}"`)
  await tool("pen")

  // ---- SR-6 The mouse: the same with the button held ------------------------------------------------------
  const strokes3b = await strokesOf(page, p3)
  const mouseCenter = [r3.left + 0.4 * W3, r3.top + 0.35 * W3]
  await penDown(page, onPage(r3, roughBox(12, 0.4 * W3, 0.35 * W3, 0.2 * W3, 0.2 * W3)), { pointerType: "mouse", pointerId: 1 })
  const mouse0 = await liveBounds(page)
  const mousePen = await page.evaluate(() => window.__sr.last)
  await penMove(page, run(mousePen, scaled(mouseCenter, mousePen, 1.4), 10))
  const mouse1 = await liveBounds(page)
  expect(mouse0 && mouse1 && near(mouse1.w / mouse0.w, 1.4, 0.08) && near(mouse1.w / mouse1.h, mouse0.w / mouse0.h, 0.015), `${name}: SR-6 the mouse with the button held resizes a snapped square the same way`, `at the snap ${fmt(mouse0)}, grown ${fmt(mouse1)}`)
  await penUp(page)
  await waitStrokes(p3, strokes3b + 1)

  // ---- SR-7 The lasso and the eraser work on the resized box ------------------------------------------------------
  await tool("lasso")
  const loop = [[r3.left + 0.1 * W3, r3.top + 0.19 * W3], [r3.left + 0.8 * W3, r3.top + 0.19 * W3], [r3.left + 0.8 * W3, r3.top + 0.52 * W3], [r3.left + 0.1 * W3, r3.top + 0.52 * W3], [r3.left + 0.1 * W3, r3.top + 0.25 * W3]]
  await penDown(page, loop, { pointerId: 77, holdMs: 0 })
  await penUp(page)
  const selected = await page
    .waitForFunction(() => { const el = document.querySelector(".lasso-box"); return !!el && el.getClientRects().length > 0 })
    .then(() => page.evaluate(() => Number(document.querySelector(".lasso-box").dataset.count)))
    .catch(() => 0)
  expect(selected === 1, `${name}: SR-7a the lasso selects the resized box and not the highlighter line`, `selected ${selected}`)
  await page.keyboard.press("Escape")
  await tool("eraser")
  const before7 = await strokesOf(page, p3)
  // A rub across the left side of the box.
  const rubAt = mouse1.left + 1
  await penDown(page, [[rubAt - 14, mouse1.cy - 10], [rubAt + 14, mouse1.cy - 10]], { pointerId: 78, holdMs: 0 })
  await penMove(page, [[rubAt + 14, mouse1.cy + 10], [rubAt - 14, mouse1.cy + 10]])
  await penUp(page)
  await page.waitForTimeout(250)
  const after7 = await strokesOf(page, p3)
  expect(after7 !== before7, `${name}: SR-7b the eraser works on the resized box`, `strokes ${before7} to ${after7}`)
  await page.click('[data-action="undo"]')
  await page.waitForTimeout(250)
  expect((await strokesOf(page, p3)) === before7, `${name}: SR-7c one undo brings back what the eraser took`, `strokes ${await strokesOf(page, p3)}`)
  await tool("pen")

  // ---- SR-8 A second device sees the resize live, and the shape after the lift ---------------------------------------------
  const origin = new URL(page.url()).origin
  const second = await page.context().browser().newContext({ ignoreHTTPSErrors: true, hasTouch: true, viewport: VIEWPORT })
  try {
    await second.addInitScript(kit.readPixelsScript)
    const other = await second.newPage()
    await other.goto(`${origin}/`)
    await other.waitForSelector("body[data-ready='1']", { timeout: 20_000 })
    await other.fill(".list-search", "shape-resize-pdf")
    await other.waitForSelector('.row.file[data-name="shape-resize-pdf"]:not(.downloading)', { timeout: 30_000 })
    await other.click('.row.file[data-name="shape-resize-pdf"] .row-main')
    await other.waitForSelector('.page[data-rendered="1"]', { timeout: 20_000 })
    await other.setViewportSize(VIEWPORT)
    await other.click('[data-action="fit"]')
    await other.waitForTimeout(400)
    await installBounds(other)
    await goToNumber(other, 1)
    const otherIds = await pageIds(other)
    const waitFor = async (check, timeout = 6000) => {
      const end = Date.now() + timeout
      while (Date.now() < end) {
        if (await check()) return true
        await new Promise((r) => setTimeout(r, 100))
      }
      return false
    }
    // Both devices show page 1 at the same place, so the two live shapes compare in client px.
    const rA = await open(p1, 1)
    const rB = await other.evaluate((id) => {
      const r = document.querySelector(`.page[data-page-id="${id}"]`).getBoundingClientRect()
      return { left: r.left, top: r.top, width: r.width, height: r.height }
    }, otherIds[0])
    const centerA = [rA.left + 0.4 * rA.width, rA.top + midY * rA.width]
    const strokesA = await strokesOf(page, p1)
    await penDown(page, onPage(rA, roughBox(12, 0.4 * rA.width, midY * rA.width, 0.2 * rA.width, 0.2 * rA.width)), { pointerId: 79 })
    const penA = await page.evaluate(() => window.__sr.last)
    const mine0 = await liveBounds(page)
    // The shape on B has the size of the shape on A, as a share of the page width.
    const same = (b, a) => b && a && near(b.w / rB.width, a.w / rA.width, 0.02) && near(b.h / rB.width, a.h / rA.width, 0.02)
    const seen0 = await waitFor(async () => same(await liveBounds(other), mine0))
    await shot(other, "shape-resize-09-second-device-snapped")
    await penMove(page, run(penA, scaled(centerA, penA, 1.5), 12))
    const mine1 = await liveBounds(page)
    const seen1 = await waitFor(async () => same(await liveBounds(other), mine1))
    const theirs1 = await liveBounds(other)
    await shot(other, "shape-resize-10-second-device-grown")
    expect(seen0 && seen1 && mine1.w > mine0.w * 1.3, `${name}: SR-8a the second device shows the snapped box, then the grown box, while the pen is down`, `A ${fmt(mine0)} to ${fmt(mine1)}, B live ${fmt(theirs1)}`)
    await penUp(page)
    await waitStrokes(p1, strokesA + 1)
    const savedOnB = await waitFor(async () => (await pageData(other, otherIds[0], "shapes")) === (await shapesOf(p1)) && Number(await pageData(other, otherIds[0], "strokes")) === strokesA + 1)
    const gone = await other.waitForFunction(() => document.querySelector("canvas.live-ink")?.dataset.remote === "0", null, { timeout: 5000 }).then(() => true).catch(() => false)
    const savedB = await savedBounds(other, otherIds[0])
    const savedA = await savedBounds(page, p1)
    expect(savedOnB && gone && same(savedB, savedA), `${name}: SR-8b after the lift the second device shows the saved shape and no live shape`, `B ${fmt(savedB)}, A ${fmt(savedA)}, shapes B "${await pageData(other, otherIds[0], "shapes")}"`)
    await page.click('[data-action="undo"]')
    const undoneOnB = await waitFor(async () => Number(await pageData(other, otherIds[0], "strokes")) === strokesA)
    expect(undoneOnB, `${name}: SR-8c one undo on the first device takes the resized box away on the second`, `strokes on B ${await pageData(other, otherIds[0], "strokes")}`)
    await other.close()
  } finally {
    await second.close()
  }

  // ---- SM Why a hold does not snap: the lines of the hub log (part C, Q-A 2:14.4) --------------------
  await checkShapeMiss(name, page, shot, kit, { penDown, penMove, penUp, run, onPage, open, tool, waitStrokes, shapesOf, pageId: p1 })
}
