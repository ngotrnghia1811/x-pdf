// The browser steps for scribble to erase (unit 4.6): a scribble of the pen
// over a written word deletes the word, in one undo step. Shading, a zigzag
// over empty paper and a long underline stay. The Settings switch turns it off.
// `X_PDF_CHECK_ONLY=scribble pnpm check:editor` runs these steps alone.
//
// All input is synthetic Pointer Events. The stylus is pointerType "pen" with
// width 0.5, and the desktop view uses pointerType "mouse". Points are in px
// from the top left corner of the page, so a scribble keeps its size on screen.

import { openToolPdf, pageItems, pathPage, tapPage } from "./check-editor-textbox.mjs"
import { fingerTaps } from "./check-editor-pen.mjs"
import { makePicture, picturePixels, waitPictures } from "./check-editor-picture.mjs"

export function random(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// Points along a polyline every `step` px, with a small jitter across the path.
function densify(poly, rand, step = 6, noise = 0.6) {
  const out = []
  for (let i = 1; i < poly.length; i++) {
    const [ax, ay] = poly[i - 1]
    const [bx, by] = poly[i]
    const length = Math.hypot(bx - ax, by - ay)
    if (length === 0) continue
    const nx = -(by - ay) / length
    const ny = (bx - ax) / length
    const count = Math.max(1, Math.round(length / step))
    for (let j = out.length === 0 ? 0 : 1; j <= count; j++) {
      const t = j / count
      const d = (rand() - 0.5) * 2 * noise
      out.push([ax + (bx - ax) * t + nx * d, ay + (by - ay) * t + ny * d])
    }
  }
  return out
}

// One letter is a polyline in a box of 28 by 34 px.
const GLYPHS = [
  [[26, 18], [3, 18], [6, 6], [16, 2], [25, 8], [24, 22], [14, 33], [3, 28]],
  [[2, 3], [3, 24], [9, 32], [19, 32], [25, 24], [26, 3], [27, 33]],
  [[2, 34], [2, 3], [4, 16], [12, 6], [21, 6], [26, 15], [26, 34]],
  [[1, 5], [7, 33], [14, 12], [21, 33], [27, 5]],
]
export const WORD_WIDTH = 148
export const WORD_HEIGHT = 34

// A word of four short strokes with its top left corner at (left, top).
export function wordStrokes(seed, left, top) {
  const rand = random(seed)
  return GLYPHS.map((glyph, i) => densify(glyph.map(([x, y]) => [left + i * 40 + x, top + y]), rand, 5, 0.4))
}

// A scribble: `passes` runs between two ends, each 60 to 100 percent of
// `extent`, with the band filled from one side to the other.
export function scribblePoints(seed, { left, top, extent, band, passes, angle = 0 }) {
  const rand = random(seed)
  const poly = []
  let far = rand() < 0.5
  const end = () => (far ? extent * (1 - 0.2 * rand()) : extent * 0.2 * rand())
  poly.push([end(), (rand() - 0.5) * band * 0.15])
  for (let k = 1; k <= passes; k++) {
    far = !far
    poly.push([end(), (band * k) / passes + (rand() - 0.5) * band * 0.15])
  }
  const turn = (angle * Math.PI) / 180
  const c = Math.cos(turn)
  const s = Math.sin(turn)
  return densify(poly.map(([x, y]) => [left + x * c - y * s, top + x * s + y * c]), rand, 6, 0.8)
}

// A stroke on a page. `points` are px from the top left corner of the page.
// With `keepDown` the pen stays down, and `penLift` lifts it later.
export const penPath = (page, id, points, { pointerType = "pen", pointerId = 900, stepMs = 6, keepDown = false } = {}) =>
  page.evaluate(
    async ({ id, points, pointerType, pointerId, stepMs, keepDown }) => {
      const scroller = document.querySelector(".scroller")
      const rect = document.querySelector(`.page[data-page-id="${id}"]`).getBoundingClientRect()
      const side = pointerType === "pen" ? 0.5 : 1
      const fire = (type, [x, y]) =>
        scroller.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId, pointerType, isPrimary: true, clientX: rect.left + x, clientY: rect.top + y, width: side, height: side, button: 0, buttons: type === "pointerup" ? 0 : 1, pressure: type === "pointerup" ? 0 : 0.5 }))
      fire("pointerdown", points[0])
      for (const point of points.slice(1)) {
        await new Promise((resolve) => setTimeout(resolve, stepMs))
        fire("pointermove", point)
      }
      if (keepDown) return
      fire("pointerup", points[points.length - 1])
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    },
    { id, points, pointerType, pointerId, stepMs, keepDown },
  )

export const penLift = (page, id, point, { pointerType = "pen", pointerId = 900 } = {}) =>
  page.evaluate(
    async ({ id, point, pointerType, pointerId }) => {
      const scroller = document.querySelector(".scroller")
      const rect = document.querySelector(`.page[data-page-id="${id}"]`).getBoundingClientRect()
      scroller.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, cancelable: true, pointerId, pointerType, isPrimary: true, clientX: rect.left + point[0], clientY: rect.top + point[1], width: 0.5, height: 0.5, button: 0, buttons: 0, pressure: 0 }))
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    },
    { id, point, pointerType, pointerId },
  )

// The page as shown: its width and height in px.
export const pageSize = (page, id) =>
  page.evaluate((id) => {
    const rect = document.querySelector(`.page[data-page-id="${id}"]`).getBoundingClientRect()
    return { w: rect.width, h: rect.height }
  }, id)

// The count of ink pixels on the canvas of the stroke in progress.
export const localInkPixels = (page) =>
  page.evaluate(() => {
    const canvas = document.querySelector("canvas.local-ink")
    if (!canvas || canvas.width === 0) return 0
    const data = window.readPixels(canvas)
    let count = 0
    for (let p = 3; p < data.length; p += 4) if (data[p] > 0) count += 1
    return count
  })

export async function checkScribble(name, page, shot, kit) {
  const { expect, strokesOf, tapSlider } = kit
  const [id] = await openToolPdf(name, page, kit, `scribble-${name}`, ["Alpha beta gamma delta", "Second line of words"])
  const count = () => strokesOf(page, id)
  const items = async () => (await pageItems(page, id)).split(",").filter(Boolean).sort().join(",")
  const undoTap = async () => {
    await fingerTaps(page, 2)
    await page.waitForTimeout(150)
  }
  const redoTap = async () => {
    await fingerTaps(page, 2, 3)
    await page.waitForTimeout(150)
  }
  const waitCount = (n) => page.waitForFunction(([id, n]) => Number(document.querySelector(`.page[data-page-id="${id}"]`)?.dataset.strokes ?? -1) === n, [id, n], { timeout: 4000 }).then(() => true).catch(() => false)

  // ---- The touch view: a 768 by 1024 tablet with the stylus ----
  await page.setViewportSize({ width: 768, height: 1024 })
  await page.click('[data-action="fit"]')
  await page.click('[data-tool="pen"]')
  // WHY a known width: the line width decides the margin of the scribble area.
  await tapSlider(page, (3 - 0.5) / 7.5)
  const size = await pageSize(page, id)
  const word = { left: 100, top: 300 }
  const stylus = (extra = {}) => ({ pointerType: "pen", ...extra })

  // SC-1: a word, a long underline, then a scribble over the word.
  const letters = wordStrokes(1, word.left, word.top)
  for (const [i, points] of letters.entries()) await penPath(page, id, points, stylus({ pointerId: 901 + i }))
  await penPath(page, id, densify([[word.left - 60, word.top + 44], [Math.min(size.w - 40, word.left + 640), word.top + 44]], random(2), 8, 0.4), stylus({ pointerId: 910 }))
  const written = await count()
  await shot(page, "scribble-before")
  const scribble = scribblePoints(3, { left: word.left - 24, top: word.top - 6, extent: 196, band: 48, passes: 6 })
  await penPath(page, id, scribble, stylus({ pointerId: 911 }))
  const afterScribble = await count()
  const leftOver = await localInkPixels(page)
  await shot(page, "scribble-after")
  expect(written === 5 && afterScribble === 1 && leftOver === 0, `${name}: SC-1 a scribble over the word deletes its 4 strokes, keeps the underline and is not saved`, `strokes ${written} -> ${afterScribble}, pixels left on the stroke canvas ${leftOver}`)

  // SC-2: one two-finger double tap brings the word back. A three-finger double tap erases it again.
  await undoTap()
  const undone = await count()
  await redoTap()
  const redone = await count()
  await undoTap()
  const restored = await count()
  expect(undone === 5 && redone === 1 && restored === 5, `${name}: SC-2 one undo brings the word back, redo deletes it again`, `strokes 1 -> ${undone} -> ${redone} -> ${restored}`)

  // SC-3: a zigzag over empty paper stays as a stroke.
  await penPath(page, id, scribblePoints(4, { left: 100, top: 560, extent: 170, band: 40, passes: 6 }), stylus({ pointerId: 912 }))
  await shot(page, "scribble-zigzag-kept")
  const zigzag = await count()
  expect(zigzag === 6, `${name}: SC-3 a zigzag over empty paper stays as a stroke`, `strokes 5 -> ${zigzag}`)

  // SC-4: shading over the word. Six parallel strokes, then one more.
  for (let i = 0; i < 7; i++) {
    const x = word.left - 10 + i * 24
    await penPath(page, id, densify([[x, word.top + 40], [x + 36, word.top - 6]], random(10 + i), 6, 0.4), stylus({ pointerId: 920 + i }))
  }
  const shaded = await count()
  expect(shaded === 13, `${name}: SC-4 shading of 7 parallel strokes over the word erases nothing`, `strokes 6 -> ${shaded}`)

  // SC-5: a text highlight goes. A text box and a picture stay.
  await page.click('[data-tool="select-text"]')
  await pathPage(page, id, [[78 / 612, 91 / 792], [150 / 612, 92 / 792]], 930)
  await page.waitForSelector(".text-select-menu", { state: "visible" })
  const marked = await items()
  await page.click('[data-tool="pen"]')
  const line = { x: (60 / 612) * size.w, y: (88 / 792) * size.h }
  await penPath(page, id, scribblePoints(5, { left: line.x, top: line.y - 22, extent: (170 / 612) * size.w, band: 44, passes: 6 }), stylus({ pointerId: 931 }))
  const highlightGone = await items()
  await undoTap()
  const highlightBack = await items()
  expect(marked === "hl" && highlightGone === "" && highlightBack === "hl" && (await count()) === shaded, `${name}: SC-5a a text highlight under a scribble goes, and undo brings it back`, `items "${marked}" -> "${highlightGone}" -> "${highlightBack}", strokes ${await count()}`)

  await page.click('[data-tool="text"]')
  await tapPage(page, id, [0.2, 0.52], 932)
  await page.keyboard.type("Typed text")
  await tapPage(page, id, [0.85, 0.92], 933)
  await page.click('[data-action="picture"]')
  await page.setInputFiles('input[data-action="picture-file"]', await makePicture(page))
  await waitPictures(page, 1)
  await page.click('[data-tool="pen"]')
  const before5 = await count()
  const second = wordStrokes(6, 0.2 * size.w + 8, 0.52 * size.h - 8)
  for (const [i, points] of second.entries()) await penPath(page, id, points, stylus({ pointerId: 940 + i }))
  const wrote5 = await count()
  await penPath(page, id, scribblePoints(7, { left: 0.2 * size.w - 16, top: 0.52 * size.h - 22, extent: 196, band: 48, passes: 6 }), stylus({ pointerId: 945 }))
  const after5 = await count()
  const kinds = await items()
  const pixels = await picturePixels(page)
  expect(wrote5 === before5 + 4 && after5 === before5 && kinds === "hl,pic,text" && pixels.red > 100, `${name}: SC-5b a text box and a picture under a scribble stay, the pen word goes`, `strokes ${before5} -> ${wrote5} -> ${after5}, items "${kinds}", picture pixels ${pixels.red}`)

  // SC-6: the Settings switch off. The same scribble stays as a stroke.
  await page.click('[data-action="settings"]:visible')
  await page.waitForSelector(".settings-dialog[open]")
  await page.click('.settings-tab[data-section="display"]')
  await page.fill('[data-action="settings-search"]', "scribble")
  const found = await page.$$eval(".settings-pane .settings-block", (nodes) => nodes.map((n) => n.dataset.section).join(","))
  const foundErase = await (async () => {
    await page.fill('[data-action="settings-search"]', "erase")
    return page.$$eval(".settings-pane .settings-block", (nodes) => nodes.map((n) => n.dataset.section).join(","))
  })()
  await page.fill('[data-action="settings-search"]', "scribble")
  const label = (await page.textContent('[data-line="scribble-erase"]')) ?? ""
  const note = (await page.textContent(".settings-pane")) ?? ""
  const initial = await page.isChecked('input[data-setting="scribbleErase"]')
  await shot(page, "scribble-settings")
  await page.uncheck('input[data-setting="scribbleErase"]')
  const stored = await page.evaluate(() => localStorage.getItem("x-pdf.scribble-erase"))
  await page.fill('[data-action="settings-search"]', "")
  await page.keyboard.press("Escape")
  await page.waitForFunction(() => !document.querySelector(".settings-dialog[open]"), null, { timeout: 3000 })
  // WHY includes: "erase" is also in the word "Eraser" of the Toolbar section.
  expect(found === "display" && foundErase.split(",").includes("display") && label.includes("Scribble to erase") && note.includes("Scribble over your ink with the pen to delete it.") && initial, `${name}: SC-6a Settings has the switch "Scribble to erase", on by default, and the search finds it by "scribble" and "erase"`, `scribble ${found}, erase ${foundErase}, on ${initial}`)
  const third = wordStrokes(8, 100, 700)
  const base6 = await count()
  for (const [i, points] of third.entries()) await penPath(page, id, points, stylus({ pointerId: 950 + i }))
  await penPath(page, id, scribblePoints(9, { left: 76, top: 694, extent: 196, band: 48, passes: 6 }), stylus({ pointerId: 955 }))
  const off = await count()
  expect(stored === "false" && off === base6 + 5, `${name}: SC-6b with the switch off the same scribble stays as a stroke and erases nothing`, `saved value ${stored}, strokes ${base6} -> ${off}`)
  await page.click('[data-action="settings"]:visible')
  await page.waitForSelector(".settings-dialog[open]")
  await page.click('.settings-tab[data-section="display"]')
  await page.check('input[data-setting="scribbleErase"]')
  const storedOn = await page.evaluate(() => localStorage.getItem("x-pdf.scribble-erase"))
  await page.keyboard.press("Escape")
  await page.waitForFunction(() => !document.querySelector(".settings-dialog[open]"), null, { timeout: 3000 })
  await penPath(page, id, scribblePoints(11, { left: 76, top: 694, extent: 196, band: 48, passes: 6 }), stylus({ pointerId: 956 }))
  const on = await count()
  expect(storedOn === "true" && on === base6, `${name}: SC-6c with the switch on again the scribble erases the word and the zigzag that stayed`, `saved value ${storedOn}, strokes ${off} -> ${on}`)

  // ---- The desktop view: the mouse ----
  await page.setViewportSize({ width: 1180, height: 820 })
  await page.click('[data-action="fit"]')
  await page.waitForTimeout(300)
  const wide = await pageSize(page, id)
  const mouse = (extra = {}) => ({ pointerType: "mouse", pointerId: 1, ...extra })
  const base7 = await count()
  const desk = { left: 120, top: 260 }
  for (const points of wordStrokes(12, desk.left, desk.top)) await penPath(page, id, points, mouse())
  await penPath(page, id, densify([[desk.left - 60, desk.top + 44], [Math.min(wide.w - 40, desk.left + 640), desk.top + 44]], random(13), 8, 0.4), mouse())
  const wrote7 = await count()
  await penPath(page, id, scribblePoints(14, { left: desk.left - 24, top: desk.top - 6, extent: 196, band: 48, passes: 6 }), mouse())
  const after7 = await count()
  expect(wrote7 === base7 + 5 && after7 === base7 + 1, `${name}: SC-7a the mouse in the desktop view: a scribble deletes the word and keeps the underline`, `strokes ${base7} -> ${wrote7} -> ${after7}`)
  await page.keyboard.press("Meta+z")
  const back7 = await waitCount(base7 + 5).then(async (ok) => (ok ? base7 + 5 : count()))
  await page.keyboard.press("Meta+Shift+z")
  const again7 = await waitCount(base7 + 1).then(async (ok) => (ok ? base7 + 1 : count()))
  expect(back7 === base7 + 5 && again7 === base7 + 1, `${name}: SC-7b Cmd+Z brings the word back, Cmd+Shift+Z deletes it again`, `strokes ${after7} -> ${back7} -> ${again7}`)
}
