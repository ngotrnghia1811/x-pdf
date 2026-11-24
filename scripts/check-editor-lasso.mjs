// The browser steps of unit 2.2: hold to shape, the lasso (move, resize, Color,
// Duplicate, Delete, undo) and the lasso Screenshot. check-editor.mjs runs them
// after the steps of unit 1.6, once for each browser, and passes its helpers.
//
// WHY a separate file: check-editor.mjs is long. These steps need only the
// helpers that it passes in `kit`.
//
// All input is synthetic Pointer Events of type "pen" (the stylus of the iPads)
// or "mouse" (the Macs). The paths are rough, like a hand: a seeded noise, so a
// run always draws the same paths.

import { writeFileSync } from "node:fs"
import path from "node:path"
import { makeTestPdf } from "../packages/editor/make-test-pdf.mjs"

// A small seeded generator. WHY seeded: a failed step must repeat.
const generator = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

// The noise of a hand: a slow wobble and a small jitter, in CSS pixels.
const handNoise = (rand, total) => {
  const phaseA = rand() * 6.28
  const phaseB = rand() * 6.28
  return (i) => ({ x: 1.6 * Math.sin((i / total) * 9 + phaseA) + (rand() - 0.5) * 1.4, y: 1.6 * Math.sin((i / total) * 7 + phaseB) + (rand() - 0.5) * 1.4 })
}

const turnAround = (cx, cy, degrees) => {
  const a = (degrees * Math.PI) / 180
  return ([x, y]) => [cx + (x - cx) * Math.cos(a) - (y - cy) * Math.sin(a), cy + (x - cx) * Math.sin(a) + (y - cy) * Math.cos(a)]
}

// A rough line from a to b.
export function roughLine(seed, a, b, count = 40) {
  const rand = generator(seed)
  const noise = handNoise(rand, count)
  return Array.from({ length: count + 1 }, (_, i) => {
    const n = noise(i)
    return [a[0] + ((b[0] - a[0]) * i) / count + n.x, a[1] + ((b[1] - a[1]) * i) / count + n.y]
  })
}

// A rough box from its top left corner, the way people draw it: four sides in
// one go, with the end a little past the start.
export function roughBox(seed, cx, cy, w, h, turn = 0, perSide = 16) {
  const rand = generator(seed)
  const corners = [
    [cx - w / 2, cy - h / 2],
    [cx + w / 2, cy - h / 2],
    [cx + w / 2, cy + h / 2],
    [cx - w / 2, cy + h / 2],
    [cx - w / 2, cy - h / 2 + h * 0.04],
  ]
  const noise = handNoise(rand, perSide * 4)
  const rotate = turnAround(cx, cy, turn)
  const points = []
  for (let side = 0; side < 4; side++) {
    const from = corners[side]
    const to = corners[side + 1]
    for (let i = 0; i < perSide; i++) {
      const n = noise(side * perSide + i)
      points.push(rotate([from[0] + ((to[0] - from[0]) * i) / perSide + n.x, from[1] + ((to[1] - from[1]) * i) / perSide + n.y]))
    }
  }
  points.push(rotate([corners[4][0] + 2, corners[4][1] + 1]))
  return points
}

// A rough circle or oval, a little more than one turn.
export function roughEllipse(seed, cx, cy, rx, ry, turn = 0, count = 64) {
  const rand = generator(seed)
  const noise = handNoise(rand, count)
  const rotate = turnAround(cx, cy, turn)
  return Array.from({ length: count + 1 }, (_, i) => {
    const angle = (i / count) * Math.PI * 2 * 1.03 - Math.PI / 2
    const n = noise(i)
    return rotate([cx + rx * Math.cos(angle) + n.x, cy + ry * Math.sin(angle) + n.y])
  })
}

// A cursive word: a row of loops. A person writes this, so no shape fits.
function roughWord(seed, x, y, width) {
  const rand = generator(seed)
  return Array.from({ length: 90 }, (_, i) => {
    const t = i / 89
    return [x + width * t + 9 * Math.cos(t * 62) + (rand() - 0.5), y + 11 * Math.sin(t * 62) + 3 * Math.sin(t * 9) + (rand() - 0.5)]
  })
}

// A short wiggle.
function wiggle(x, y) {
  return Array.from({ length: 16 }, (_, i) => [x + i * 4, y + (i % 2 === 0 ? -7 : 7)])
}

// An arc over `width` px, `height` px high. The lasso steps use arcs because
// the box of an arc has a size in both directions.
function arc(x, y, width, height, count = 24) {
  return Array.from({ length: count + 1 }, (_, i) => [x + (width * i) / count, y - height * Math.sin((Math.PI * i) / count)])
}

// A loop around a rectangle, drawn with the pen: a rough rectangle that does
// not close, so the lasso closes it with a straight line.
function loopAround(left, top, right, bottom) {
  const side = (a, b, n = 8) => Array.from({ length: n }, (_, i) => [a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n])
  return [...side([left, top], [right, top]), ...side([right, top], [right, bottom]), ...side([right, bottom], [left, bottom]), ...side([left, bottom], [left, top + (bottom - top) * 0.15]), [left + 2, top + (bottom - top) * 0.1]]
}

export async function checkLasso(name, page, shot, kit) {
  const { expect, pageIds, isShown, toolbarRows, goToNumber, pageData, strokesOf } = kit
  const wide = name !== "webkit"
  const home = wide ? { width: 1180, height: 820 } : { width: 768, height: 1024 }
  const row = (fileName) => `.row.file[data-name="${fileName}"]`
  const waitAnyRendered = () => page.waitForSelector('.page[data-rendered="1"]', { timeout: 20_000 })
  const near = (a, b, tolerance) => Math.abs(a - b) <= tolerance

  // ---- Helpers -------------------------------------------------------------

  const backToList = async () => {
    await page.click('[data-action="back"]')
    await page.waitForSelector(".list-bar", { state: "visible" })
  }
  const rectOf = (id) =>
    page.evaluate((id) => {
      const r = document.querySelector(`.page[data-page-id="${id}"]`).getBoundingClientRect()
      return { left: r.left, top: r.top, width: r.width, height: r.height }
    }, id)
  // One run of Pointer Events on the scroller, in client pixels.
  // `hold` is the quiet time before the pen goes up. `keepDown` leaves the pen down.
  const trace = (points, { pointerType = "pen", pointerId = 71, hold = 0, stepMs = 8, keepDown = false } = {}) =>
    page.evaluate(
      async ({ points, pointerType, pointerId, hold, stepMs, keepDown }) => {
        const scroller = document.querySelector(".scroller")
        const fire = (type, [x, y]) => scroller.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId, pointerType, isPrimary: true, clientX: x, clientY: y, width: 1, height: 1, button: 0, buttons: type === "pointerup" ? 0 : 1, pressure: type === "pointerup" ? 0 : 0.5 }))
        fire("pointerdown", points[0])
        for (let i = 1; i < points.length; i++) {
          await new Promise((r) => setTimeout(r, stepMs))
          fire("pointermove", points[i])
        }
        if (hold > 0) await new Promise((r) => setTimeout(r, hold))
        if (!keepDown) {
          fire("pointerup", points[points.length - 1])
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
        }
      },
      { points, pointerType, pointerId, hold, stepMs, keepDown },
    )
  const release = (point, { pointerType = "pen", pointerId = 71 } = {}) =>
    page.evaluate(
      async ({ point, pointerType, pointerId }) => {
        document.querySelector(".scroller").dispatchEvent(new PointerEvent("pointerup", { bubbles: true, cancelable: true, pointerId, pointerType, isPrimary: true, clientX: point[0], clientY: point[1], width: 1, height: 1, button: 0, buttons: 0, pressure: 0 }))
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
      },
      { point, pointerType, pointerId },
    )
  // Paths in px relative to the top left of a page, moved to client pixels.
  const onPage = (rect, points) => points.map(([x, y]) => [rect.left + x, rect.top + y])
  // WHY the wait and the fresh rects below: the Lasso and the Eraser hide the color
  // pins and the slider. The toolbar can then have fewer rows, and the page moves.
  // A rect that a step measured before a change of tool can be a row off.
  const tool = async (which) => {
    await page.click(`[data-tool="${which}"]`)
    await page.waitForTimeout(200)
  }
  const loopOn = async (id, left, top, right, bottom) => onPage(await rectOf(id), loopAround(left, top, right, bottom))
  const shapesOf = async (id) => (await pageData(page, id, "shapes")) ?? ""
  const waitShapes = (id, expected) =>
    page
      .waitForFunction(([id, expected]) => document.querySelector(`.page[data-page-id="${id}"]`)?.dataset.shapes === expected, [id, expected], { timeout: 4000 })
      .then(() => true)
      .catch(() => false)
  const waitStrokes = (id, n) =>
    page
      .waitForFunction(([id, n]) => document.querySelector(`.page[data-page-id="${id}"]`)?.dataset.strokes === String(n), [id, n], { timeout: 4000 })
      .then(() => true)
      .catch(() => false)
  // The pixels of the ink canvas of a page: the count, the bounds as fractions of
  // the canvas, and the most common opaque color.
  const inkState = (id) =>
    page.evaluate((id) => {
      const canvas = window.inkCanvas(`.page[data-page-id="${id}"]`)
      if (!canvas || canvas.width === 0) return { pixels: 0, box: [0, 0, 0, 0], color: "", width: 0, height: 0 }
      const data = window.readPixels(canvas)
      let pixels = 0
      let minX = canvas.width
      let minY = canvas.height
      let maxX = -1
      let maxY = -1
      const colors = new Map()
      for (let y = 0; y < canvas.height; y++)
        for (let x = 0; x < canvas.width; x++) {
          const at = (y * canvas.width + x) * 4
          if (data[at + 3] === 0) continue
          pixels += 1
          if (x < minX) minX = x
          if (x > maxX) maxX = x
          if (y < minY) minY = y
          if (y > maxY) maxY = y
          if (data[at + 3] > 200) {
            const key = `#${[0, 1, 2].map((k) => data[at + k].toString(16).padStart(2, "0")).join("")}`
            colors.set(key, (colors.get(key) ?? 0) + 1)
          }
        }
      let color = ""
      let best = 0
      for (const [key, count] of colors) if (count > best) [color, best] = [key, count]
      return { pixels, box: [minX / canvas.width, minY / canvas.height, (maxX + 1) / canvas.width, (maxY + 1) / canvas.height], color, width: canvas.width, height: canvas.height }
    }, id)
  // The gap between each corner of the ink bounds and the nearest ink pixel, in
  // canvas pixels. A sharp corner has a gap near 0. A rounded corner has a gap.
  const cornerGap = (id) =>
    page.evaluate((id) => {
      const canvas = window.inkCanvas(`.page[data-page-id="${id}"]`)
      const data = window.readPixels(canvas)
      let minX = canvas.width
      let minY = canvas.height
      let maxX = -1
      let maxY = -1
      for (let y = 0; y < canvas.height; y++)
        for (let x = 0; x < canvas.width; x++)
          if (data[(y * canvas.width + x) * 4 + 3] > 100) {
            if (x < minX) minX = x
            if (x > maxX) maxX = x
            if (y < minY) minY = y
            if (y > maxY) maxY = y
          }
      const corners = [
        [minX, minY],
        [maxX, minY],
        [maxX, maxY],
        [minX, maxY],
      ]
      const gaps = corners.map(([cx, cy]) => {
        let best = 99
        for (let y = cy - 30; y <= cy + 30; y++)
          for (let x = cx - 30; x <= cx + 30; x++)
            if (x >= 0 && y >= 0 && x < canvas.width && y < canvas.height && data[(y * canvas.width + x) * 4 + 3] > 100) best = Math.min(best, Math.hypot(x - cx, y - cy))
        return best
      })
      return { gaps, width: canvas.width }
    }, id)
  const boxRect = () =>
    page.evaluate(() => {
      const el = document.querySelector(".lasso-box")
      if (!el || el.getClientRects().length === 0) return null
      const r = el.getBoundingClientRect()
      return { left: r.left, top: r.top, width: r.width, height: r.height, count: Number(el.dataset.count), ink: el.dataset.ink }
    })
  const waitBox = (count) =>
    page
      .waitForFunction((count) => { const el = document.querySelector(".lasso-box"); return !!el && el.getClientRects().length > 0 && (count === undefined || el.dataset.count === String(count)) }, count, { timeout: 4000 })
      .then(() => true)
      .catch(() => false)
  const noBox = () =>
    page
      .waitForFunction(() => { const el = document.querySelector(".lasso-box"); return !el || el.getClientRects().length === 0 }, null, { timeout: 4000 })
      .then(() => true)
      .catch(() => false)
  const menuButtons = () =>
    page.evaluate(() => [...document.querySelectorAll(".lasso-menu .lasso-button")].filter((b) => b.getClientRects().length > 0).map((b) => b.dataset.action.replace("lasso-", "")))
  const handle = (corner) =>
    page.evaluate((corner) => {
      const r = document.querySelector(`.lasso-handle[data-corner="${corner}"]`).getBoundingClientRect()
      return [r.left + r.width / 2, r.top + r.height / 2]
    }, corner)
  const undo = async () => {
    await page.click('[data-action="undo"]')
    await page.waitForTimeout(250)
  }

  // ---- Setup ---------------------------------------------------------------
  if (!(await isShown(page, ".list-bar"))) await backToList()
  await page.setViewportSize(home)
  const buffer = makeTestPdf({ pages: ["Lasso one", "Lasso two", "Lasso three"].map((text) => ({ lines: [text, "Some text on the page"] })) })
  await page.setInputFiles("input.file-input", { name: "lasso-pdf.pdf", mimeType: "application/pdf", buffer })
  await page.waitForSelector(row("lasso-pdf"))
  await page.click(`${row("lasso-pdf")} .row-main`)
  await waitAnyRendered()
  // WHY: the narrow-screen menu must remain usable beside an overlaid panel.
  if (!wide && await page.getAttribute('[data-action="side-panel"]', 'aria-pressed') !== 'true') {
    await page.click('[data-action="side-panel"]')
  }
  const ids = await pageIds(page)
  const [p1, p2, p3] = ids
  await goToNumber(page, 1)
  await page.waitForTimeout(400)
  await tool("pen")

  // ---- 1. Hold to shape ---------------------------------------------------------
  // Each row: the rough input without a hold at the left, and the same input with
  // a hold of 600 ms at the right. The screenshot shows both.
  const r1 = await rectOf(p1)
  const W = r1.width
  // WHY these rows: the text of the test page sits at 14 to 22 % of the width
  // from the top, so the shapes stay clear of it.
  const rows = [0.08 * W, 0.35 * W, 0.53 * W, 0.72 * W]
  const left = 0.27 * W
  const right = 0.73 * W
  const lineAt = (cx, cy) => roughLine(11, [cx - 0.14 * W, cy + 0.01 * W], [cx + 0.14 * W, cy - 0.01 * W])
  const boxAt = (cx, cy) => roughBox(12, cx, cy, 0.24 * W, 0.1 * W)
  const circleAt = (cx, cy) => roughEllipse(13, cx, cy, 0.06 * W, 0.06 * W)
  const ovalAt = (cx, cy) => roughEllipse(14, cx, cy, 0.13 * W, 0.06 * W, 20)
  const makers = [lineAt, boxAt, circleAt, ovalAt]
  // A hold of 1.2 times the 0.5 s of the page. WHY: the page timer starts at the
  // last move that went more than 4 px.
  const HOLD = 650
  // Freehand input first, at the left.
  for (let i = 0; i < 4; i++) await trace(onPage(r1, makers[i](left, rows[i])), { pointerId: 71 + i })
  await waitStrokes(p1, 4)
  const rawShapes = await shapesOf(p1)
  // The same input with a hold, at the right.
  for (let i = 0; i < 4; i++) {
    await trace(onPage(r1, makers[i](right, rows[i])), { pointerId: 81 + i, hold: HOLD })
    await waitStrokes(p1, 5 + i)
  }
  const gotShapes = await waitShapes(p1, "line,box,ellipse,ellipse")
  const heldShapes = await shapesOf(p1)
  await shot(page, "shapes")
  expect(rawShapes === "" && gotShapes, `${name}: L1a a hold of 0.6 s makes a clean line, box, circle and oval from a rough pen path, and no hold changes nothing`, `without hold "${rawShapes}", with hold "${heldShapes}", strokes ${await strokesOf(page, p1)}`)

  // A rough box has sharp corners: compare the corner gap of the freehand stroke
  // with the one of the clean shape. Each box sits alone on a page of its own.
  await goToNumber(page, 2)
  await page.waitForTimeout(300)
  const r2 = await rectOf(p2)
  await trace(onPage(r2, boxAt(0.3 * r2.width, 0.1 * r2.width)), { pointerId: 91 })
  await waitStrokes(p2, 1)
  const freeGap = await cornerGap(p2)
  // The corner gap of the clean box alone: one Undo takes the freehand box away
  // (WHY not the eraser: its mode is a saved choice that an earlier step can change).
  await undo()
  await waitStrokes(p2, 0)
  await trace(onPage(r2, boxAt(0.7 * r2.width, 0.1 * r2.width + 0.4 * r2.width)), { pointerId: 92, hold: HOLD })
  await waitShapes(p2, "box")
  const shapeGap = await cornerGap(p2)
  const lineWidthPx = 2 * (r2.width / 612) * (freeGap.width / r2.width)
  const sharp = Math.max(...shapeGap.gaps) <= lineWidthPx * 0.9 + 1.2 && Math.max(...shapeGap.gaps) < Math.max(...freeGap.gaps)
  expect(sharp, `${name}: L1b the corners of a clean box are sharp in the pixels (smaller gap than the freehand box)`, `corner gaps in canvas px: freehand ${freeGap.gaps.map((g) => g.toFixed(1))}, clean ${shapeGap.gaps.map((g) => g.toFixed(1))}, line width ${lineWidthPx.toFixed(1)} px`)

  // 2. A short wiggle and a written word with a hold stay as drawn.
  await goToNumber(page, 1)
  await page.waitForTimeout(300)
  const r1b = await rectOf(p1)
  const before2 = await strokesOf(page, p1)
  const shapesBefore2 = await shapesOf(p1)
  await trace(onPage(r1b, wiggle(0.3 * W, 0.92 * W)), { pointerId: 101, hold: HOLD })
  await trace(onPage(r1b, roughWord(5, 0.3 * W, 1.0 * W, 0.4 * W)), { pointerId: 102, hold: HOLD })
  await waitStrokes(p1, before2 + 2)
  const after2 = await strokesOf(page, p1)
  const shapesAfter2 = await shapesOf(p1)
  expect(after2 === before2 + 2 && shapesAfter2 === shapesBefore2, `${name}: L2 a short wiggle and a written word with a hold stay as drawn`, `strokes ${before2} to ${after2}, shapes "${shapesBefore2}" to "${shapesAfter2}"`)

  // 3. The highlighter: a hold makes a straight line. A circle stays as drawn.
  await tool("highlighter")
  const before3 = await strokesOf(page, p1)
  await trace(onPage(r1b, roughLine(21, [0.15 * W, 1.08 * W], [0.85 * W, 1.08 * W + 4], 50)), { pointerId: 111, hold: HOLD })
  await waitStrokes(p1, before3 + 1)
  const lineShape3 = await waitShapes(p1, `${shapesBefore2},line`)
  const shapesLine3 = await shapesOf(p1)
  await trace(onPage(r1b, roughEllipse(22, 0.5 * W, 1.18 * W, 0.07 * W, 0.07 * W)), { pointerId: 112, hold: HOLD })
  await waitStrokes(p1, before3 + 2)
  const shapesCircle3 = await shapesOf(p1)
  expect(lineShape3 && shapesCircle3 === shapesLine3 && (await strokesOf(page, p1)) === before3 + 2, `${name}: L3 the highlighter with a hold gives a straight line, and a highlighter circle with a hold stays as drawn`, `after line "${shapesLine3}", after circle "${shapesCircle3}"`)

  // The mouse works the same way.
  await tool("pen")
  await goToNumber(page, 2)
  await page.waitForTimeout(300)
  const r2m = await rectOf(p2)
  await trace(onPage(r2m, roughLine(31, [0.2 * r2m.width, 0.75 * r2m.width], [0.8 * r2m.width, 0.77 * r2m.width], 50)), { pointerType: "mouse", pointerId: 1, hold: HOLD })
  const mouseShape = await waitShapes(p2, "box,line")
  expect(mouseShape, `${name}: L3b the mouse with the button held still makes a clean line too`, `shapes "${await shapesOf(p2)}"`)

  // ---- 4. Lasso: a loop around 2 of 3 strokes -------------------------------------
  const w2 = (await rectOf(p2)).width
  // Clear page 2 of the tests of step 1: the lasso steps need 3 arcs only.
  await tool("lasso")
  await trace(await loopOn(p2, 0.02 * w2, 0.0, 0.98 * w2, 0.9 * w2), { pointerId: 121 })
  await waitBox()
  await page.click('[data-action="lasso-delete"]')
  await waitStrokes(p2, 0)
  await tool("pen")
  const r2b = await rectOf(p2)
  const arcs = [arc(0.2 * w2, 0.33 * w2, 0.6 * w2, 0.07 * w2), arc(0.2 * w2, 0.5 * w2, 0.6 * w2, 0.07 * w2), arc(0.2 * w2, 0.67 * w2, 0.6 * w2, 0.07 * w2)]
  for (let i = 0; i < 3; i++) await trace(onPage(r2b, arcs[i]), { pointerId: 131 + i })
  await waitStrokes(p2, 3)
  await tool("lasso")
  const around = async () => {
    await trace(await loopOn(p2, 0.1 * w2, 0.2 * w2, 0.9 * w2, 0.55 * w2), { pointerId: 141 })
    const found = await waitBox(2)
    if (!found) {
      await shot(page, "lasso-selection-failure")
      throw new Error(`The loop did not select two strokes. Box ${JSON.stringify(await boxRect())}, page ${JSON.stringify(await rectOf(p2))}`)
    }
    return found
  }
  // The loop in progress shows as a dashed line.
  const loopTwo = await loopOn(p2, 0.1 * w2, 0.2 * w2, 0.9 * w2, 0.55 * w2)
  await trace(loopTwo, { pointerId: 142, keepDown: true })
  await page.waitForTimeout(150)
  await shot(page, "lasso-loop")
  await release(loopTwo[loopTwo.length - 1], { pointerId: 142 })
  const picked = await waitBox(2)
  const menu4 = await menuButtons()
  const box4 = await boxRect()
  await shot(page, "lasso-menu")
  expect(picked && box4 !== null && box4.count === 2 && box4.ink === "true" && ["color", "duplicate", "delete", "screenshot"].every((b) => menu4.includes(b)), `${name}: L4 a loop around 2 of 3 strokes selects 2, shows the dashed box and the menu (Color, Duplicate, Delete, Screenshot)`, `count ${box4?.count}, menu ${menu4}`)

  // ---- 5. Move, resize, Color, Duplicate, Delete: each is one undo step -------------
  const snapshot = async () => ({ ink: await inkState(p2), strokes: await strokesOf(page, p2) })
  const same = (a, b) => a.strokes === b.strokes && near(a.ink.box[0], b.ink.box[0], 0.004) && near(a.ink.box[1], b.ink.box[1], 0.004) && near(a.ink.box[2], b.ink.box[2], 0.004) && near(a.ink.box[3], b.ink.box[3], 0.004) && near(a.ink.pixels / Math.max(1, b.ink.pixels), 1, 0.03) && a.ink.color === b.ink.color

  const s0 = await snapshot()
  // Move: drag inside the box.
  const b0 = await boxRect()
  const centerAt = (b) => [b.left + b.width / 2, b.top + b.height / 2]
  const [cx0, cy0] = centerAt(b0)
  await trace([[cx0, cy0], [cx0 + 20, cy0 + 20], [cx0 + 60, cy0 + 50], [cx0 + 90, cy0 + 70]], { pointerId: 151 })
  await page.waitForTimeout(250)
  const s1 = await snapshot()
  const b1 = await boxRect()
  const movedBy = b1 ? [b1.left - b0.left, b1.top - b0.top] : [0, 0]
  const movedOk = s1.strokes === 3 && near(movedBy[0], 90, 3) && near(movedBy[1], 70, 3) && !same(s0, s1)
  await shot(page, "lasso-moved")
  await undo()
  const s1u = await snapshot()
  expect(movedOk && same(s0, s1u), `${name}: L5a a drag inside the box moves the 2 strokes, and one Undo brings them back`, `box moved by ${movedBy.map((v) => v.toFixed(1))} px, strokes ${s1.strokes}, back ${same(s0, s1u)}`)
  expect(await noBox(), `${name}: L5b the selection is gone after Undo`)

  // Resize: drag the lower right corner. The proportions stay, the upper left corner stays.
  await around()
  const rb0 = await boxRect()
  const [hx, hy] = await handle("se")
  await trace([[hx, hy], [hx + 10, hy + 5], [hx + 40, hy + 25], [hx + 80, hy + 40]], { pointerId: 152 })
  await page.waitForTimeout(250)
  const rb1 = await boxRect()
  const s2 = await snapshot()
  const factorW = rb1 ? rb1.width / rb0.width : 0
  const factorH = rb1 ? rb1.height / rb0.height : 0
  const resizedOk = rb1 !== null && Math.abs(factorW - factorH) < 0.03 && factorW > 1.05 && near(rb1.left, rb0.left, 2) && near(rb1.top, rb0.top, 2) && s2.strokes === 3
  await shot(page, "lasso-resized")
  await undo()
  const s2u = await snapshot()
  expect(resizedOk && same(s0, s2u), `${name}: L5c a drag on a corner resizes the 2 strokes with their proportions, and one Undo brings them back`, `factor ${factorW.toFixed(3)} by ${factorH.toFixed(3)}, corner moved ${rb1 ? (rb1.left - rb0.left).toFixed(1) : "?"},${rb1 ? (rb1.top - rb0.top).toFixed(1) : "?"}, back ${same(s0, s2u)}`)

  // Color: the second pinned color.
  const pinColors = await page.evaluate(() => [...document.querySelectorAll(".lasso-swatch")].map((s) => s.dataset.color))
  await around()
  try {
    await page.click('[data-action="lasso-color"]', { timeout: 5000 })
  } catch (error) {
    await shot(page, "lasso-color-failure")
    const state = await page.evaluate(() => {
      const target = document.querySelector('[data-action="lasso-color"]')
      const rect = target?.getBoundingClientRect()
      return { rect: rect?.toJSON(), hit: rect ? document.elementsFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2).map((el) => `${el.tagName}.${el.className}`) : [], hidden: target?.hidden, pointer: target ? getComputedStyle(target).pointerEvents : '' }
    })
    throw new Error(`Color state ${JSON.stringify(state)}. ${error}`)
  }
  const swatches = await page.evaluate(() => [...document.querySelectorAll(".lasso-swatch")].filter((s) => s.getClientRects().length > 0).map((s) => s.dataset.color))
  const pickColor = swatches.find((c) => c !== s0.ink.color) ?? swatches[1]
  await page.click(`.lasso-swatch[data-color="${pickColor}"]`)
  await page.waitForTimeout(250)
  const s3 = await snapshot()
  const rgbOf = (hex) => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16))
  const colorShown = s3.ink.color !== "" && rgbOf(s3.ink.color).every((v, i) => Math.abs(v - rgbOf(pickColor)[i]) <= 6)
  await undo()
  const s3u = await snapshot()
  expect(swatches.length >= 2 && colorShown && same(s0, s3u), `${name}: L5d Color gives the 2 strokes a pinned color, and one Undo brings the old color back`, `pins in menu ${swatches.length}, picked ${pickColor}, dominant color now ${s3.ink.color}, back ${same(s0, s3u)} (${pinColors.length} swatches in the page)`)

  // Duplicate: 2 new strokes, a little to the lower right. The copies stay selected.
  await around()
  const d0 = await boxRect()
  await page.click('[data-action="lasso-duplicate"]')
  await page.waitForTimeout(250)
  const s4 = await snapshot()
  const d1 = await boxRect()
  const shiftedBy = d1 ? [d1.left - d0.left, d1.top - d0.top] : [0, 0]
  const dupOk = s4.strokes === 5 && d1 !== null && d1.count === 2 && shiftedBy[0] > 8 && shiftedBy[1] > 8 && shiftedBy[0] < 40
  await undo()
  const s4u = await snapshot()
  expect(dupOk && same(s0, s4u), `${name}: L5e Duplicate adds 2 strokes about 16 page units to the lower right, selects the copies, and one Undo removes them`, `strokes ${s4.strokes}, copies moved by ${shiftedBy.map((v) => v.toFixed(1))} px, back ${same(s0, s4u)}`)

  // Delete: 2 strokes go, as one undo step.
  await around()
  await page.click('[data-action="lasso-delete"]')
  await waitStrokes(p2, 1)
  const s5 = await snapshot()
  const deleted = s5.strokes === 1 && (await noBox())
  await undo()
  const s5u = await snapshot()
  expect(deleted && same(s0, s5u), `${name}: L5f Delete removes the 2 strokes, and one Undo brings them back`, `strokes ${s5.strokes}, back ${same(s0, s5u)}`)

  // Redo, and a stroke of the other pen position: the undo stack holds one step each.
  await page.click('[data-action="redo"]')
  await page.waitForTimeout(250)
  expect((await strokesOf(page, p2)) === 1, `${name}: L5g Redo does the Delete again`)
  await undo()

  // Esc, a tap outside and a change of tool clear the selection.
  await around()
  await page.keyboard.press("Escape")
  const escCleared = await noBox()
  await around()
  const outside = onPage(await rectOf(p2), [[0.05 * w2, 0.95 * w2]])
  await trace([outside[0], outside[0]], { pointerId: 161 })
  const tapCleared = await noBox()
  await around()
  await tool("pen")
  const toolCleared = await noBox()
  await tool("lasso")
  expect(escCleared && tapCleared && toolCleared, `${name}: L5h Esc, a tap outside the box and a change of tool clear the selection`, `Esc ${escCleared}, tap ${tapCleared}, tool ${toolCleared}`)

  // ---- 6. A loop with no ink shows only Screenshot -------------------------------------
  await trace(await loopOn(p2, 0.1 * w2, 0.8 * w2, 0.9 * w2, 1.0 * w2), { pointerId: 171 })
  const emptyBox = await waitBox(0)
  const menu6 = await menuButtons()
  const box6 = await boxRect()
  expect(emptyBox && box6?.ink === "false" && menu6.join(",") === "screenshot", `${name}: L6 a loop with no ink shows the dashed box with the Screenshot button only`, `menu ${menu6}`)
  await page.keyboard.press("Escape")

  // ---- 7. Screenshot -------------------------------------------------------------------------
  // WHY the stubs: a desktop browser has no share sheet for files, and the check
  // must read the picture. The page copies it with navigator.clipboard.write.
  await page.evaluate(() => {
    window.__pictures = []
    window.__clipboardMode = "copy"
    Object.defineProperty(navigator, "canShare", { value: undefined, configurable: true })
    Object.defineProperty(navigator, "share", { value: undefined, configurable: true })
    navigator.clipboard.write = async (items) => {
      if (window.__clipboardMode === "reject") throw new DOMException("denied", "NotAllowedError")
      const blob = await items[0].getType("image/png")
      window.__pictures.push(blob)
    }
  })
  const pngInfo = () =>
    page.evaluate(async () => {
      const blob = window.__pictures[window.__pictures.length - 1]
      if (!blob) return null
      const bitmap = await createImageBitmap(blob)
      const copy = document.createElement("canvas")
      copy.width = bitmap.width
      copy.height = bitmap.height
      const ctx = copy.getContext("2d", { willReadFrequently: true })
      ctx.drawImage(bitmap, 0, 0)
      const data = ctx.getImageData(0, 0, copy.width, copy.height).data
      let dark = 0
      let colored = 0
      let white = 0
      for (let i = 0; i < data.length; i += 4) {
        const [r, g, b] = [data[i], data[i + 1], data[i + 2]]
        if (r > 245 && g > 245 && b > 245) white += 1
        else if (Math.max(r, g, b) - Math.min(r, g, b) > 60) colored += 1
        else if (r < 110 && g < 110 && b < 110) dark += 1
      }
      return { width: bitmap.width, height: bitmap.height, dark, colored, white, size: blob.size, type: blob.type }
    })
  // The picture of ink over PDF text: strokes in a color across the text of page 3.
  await goToNumber(page, 3)
  await page.waitForTimeout(300)
  await tool("pen")
  const blue = await page.evaluate(() => [...document.querySelectorAll(".pin")].map((p) => p.dataset.color).find((c) => { const v = [1, 3, 5].map((i) => Number.parseInt(c.slice(i, i + 2), 16)); return Math.max(...v) - Math.min(...v) > 80 }))
  await page.click(`.pin[data-color="${blue}"]`)
  const r3b = await rectOf(p3)
  const w3 = r3b.width
  // The text of the page sits at 12 to 55 % of the width and 9 to 19 % of the height.
  await trace(onPage(r3b, arc(0.1 * w3, 0.2 * w3, 0.5 * w3, 0.06 * w3)), { pointerId: 181 })
  await trace(onPage(r3b, arc(0.1 * w3, 0.26 * w3, 0.5 * w3, 0.06 * w3)), { pointerId: 182 })
  await waitStrokes(p3, 3)
  await tool("lasso")
  await trace(await loopOn(p3, 0.05 * w3, 0.05 * w3, 0.68 * w3, 0.3 * w3), { pointerId: 183 })
  const sel7 = await waitBox(2)
  const area7 = await boxRect()
  await page.click('[data-action="lasso-screenshot"]')
  await page.waitForFunction(() => window.__pictures.length === 1, null, { timeout: 15_000 }).catch(() => undefined)
  const png7 = await pngInfo()
  const pageScale = r3b.width / 612
  // The area is the box of the strokes plus a margin of 3 units, at 2 pixels for each unit.
  const wantedW = Math.round((area7.width / pageScale + 6) * 2)
  const wantedH = Math.round((area7.height / pageScale + 6) * 2)
  expect(sel7 && png7 !== null && png7.type === "image/png" && near(png7.width, wantedW, 24) && near(png7.height, wantedH, 24) && png7.colored > 150 && png7.dark > 60 && png7.white > png7.width * png7.height * 0.3, `${name}: L7a Screenshot of ink over PDF text gives a PNG of the dashed box at 2 pixels per unit with ink pixels, page pixels and a white page`, `PNG ${png7?.width}x${png7?.height} (wanted about ${wantedW}x${wantedH}), ink ${png7?.colored}, text ${png7?.dark}, white ${png7?.white}, ${png7?.size} bytes`)
  // The PNG that the Screenshot made, for the user to look at.
  if (png7) {
    const base64 = await page.evaluate(async () => {
      const bytes = new Uint8Array(await window.__pictures[0].arrayBuffer())
      let text = ""
      for (const byte of bytes) text += String.fromCharCode(byte)
      return btoa(text)
    })
    const file = path.join(kit.logDir, `editor-${name}-lasso-screenshot-result.png`)
    writeFileSync(file, Buffer.from(base64, "base64"))
    console.log(`      screenshot ${file}`)
  }
  await page.keyboard.press("Escape")

  // A loop with no ink around the text: the picture holds the page text and no ink.
  await trace(await loopOn(p3, 0.05 * w3, 0.08 * w3, 0.6 * w3, 0.16 * w3), { pointerId: 184 })
  // WHY the strokes: the loop may select the arcs it touches. The area test below
  // needs a loop that selects nothing, so it uses a place with no stroke.
  const empty7 = await boxRect()
  if (empty7 && empty7.ink === "true") await page.keyboard.press("Escape")
  await trace(await loopOn(p3, 0.05 * w3, 0.45 * w3, 0.6 * w3, 0.55 * w3), { pointerId: 185 })
  await waitBox(0)
  await page.click('[data-action="lasso-screenshot"]')
  await page.waitForFunction(() => window.__pictures.length === 2, null, { timeout: 15_000 }).catch(() => undefined)
  const png7b = await pngInfo()
  expect(png7b !== null && png7b.width > 100 && png7b.colored === 0 && png7b.white > png7b.width * png7b.height * 0.95, `${name}: L7b Screenshot of a loop with no ink gives a white PNG of the page area with no ink`, `PNG ${png7b?.width}x${png7b?.height}, ink ${png7b?.colored}, white ${png7b?.white}`)
  await page.keyboard.press("Escape")

  // The download path: the clipboard refuses, so the page saves a file.
  await page.evaluate(() => { window.__clipboardMode = "reject" })
  await trace(await loopOn(p3, 0.05 * w3, 0.05 * w3, 0.68 * w3, 0.3 * w3), { pointerId: 186 })
  await waitBox(2)
  const [download] = await Promise.all([page.waitForEvent("download", { timeout: 15_000 }).catch(() => null), page.click('[data-action="lasso-screenshot"]')])
  const fileName7 = download ? download.suggestedFilename() : ""
  expect(fileName7 === "lasso-pdf page 3.png", `${name}: L7c if the clipboard refuses, the Screenshot is a download named "<PDF name> page <N>.png"`, `file "${fileName7}"`)
  await page.keyboard.press("Escape")

  // ---- 8. Lock and Settings, Toolbar ---------------------------------------------------------
  await trace(await loopOn(p3, 0.05 * w3, 0.05 * w3, 0.68 * w3, 0.3 * w3), { pointerId: 187 })
  await waitBox(2)
  await page.click('[data-action="lock"]')
  const hiddenInLock = !(await isShown(page, '[data-tool="lasso"]'))
  const clearedByLock = await noBox()
  await page.click('[data-action="lock"]')
  const backAfterLock = await isShown(page, '[data-tool="lasso"]')
  expect(hiddenInLock && clearedByLock && backAfterLock, `${name}: L8a Lock hides the lasso button and clears the selection`, `hidden ${hiddenInLock}, cleared ${clearedByLock}, back ${backAfterLock}`)
  await page.click('[data-action="settings"]:visible')
  await page.waitForSelector(".settings-dialog[open]")
  await page.click('.settings-tab[data-section="toolbar"]')
  const hasBox = await page.$('input[data-button="lasso"]')
  await page.uncheck('input[data-button="lasso"]')
  await page.keyboard.press("Escape")
  await page.waitForFunction(() => !document.querySelector(".settings-dialog[open]"), null, { timeout: 3000 })
  const hiddenByChoice = !(await isShown(page, '[data-tool="lasso"]'))
  await page.click('[data-action="settings"]:visible')
  await page.waitForSelector(".settings-dialog[open]")
  await page.click('.settings-tab[data-section="toolbar"]')
  await page.check('input[data-button="lasso"]')
  await page.keyboard.press("Escape")
  await page.waitForFunction(() => !document.querySelector(".settings-dialog[open]"), null, { timeout: 3000 })
  const shownAgain = await isShown(page, '[data-tool="lasso"]')
  expect(hasBox !== null && hiddenByChoice && shownAgain, `${name}: L8b Settings, Toolbar has a check box for the lasso button, and it hides and shows the button`, `box ${hasBox !== null}, hidden ${hiddenByChoice}, shown ${shownAgain}`)

  // ---- 9. The toolbar still fits -----------------------------------------------------------------
  const rowsAt = async (width, height) => {
    await page.setViewportSize({ width, height })
    await page.waitForTimeout(300)
    return toolbarRows(page)
  }
  const rows1180 = await rowsAt(1180, 820)
  const rows768 = await rowsAt(768, 1024)
  await page.setViewportSize(home)
  await page.waitForTimeout(300)
  expect(rows1180 <= 2 && rows768 <= 2, `${name}: L9 the toolbar with the lasso button and longer slider has at most 2 rows at 1180 and 768 px`, `rows: 1180 px ${rows1180}, 768 px ${rows768}`)
  await tool("pen")
  await backToList()
}
