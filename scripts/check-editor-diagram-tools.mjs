// The browser steps of unit 4.9: the x-pdf tools (Pen, Highlighter, Eraser, Lasso)
// in a diagram. `X_PDF_CHECK_ONLY=diagram-tools pnpm check:editor` runs them alone.
//
// All on this machine, on throwaway folders: the real hub (started by
// check-editor.mjs), one FAKE OpenChamber server and one real bridge for one fake
// Mac. A real OpenChamber server and a real .opencode-v2 folder are never read or
// written: the scene below is made here, not copied from a real diagram.
// All pen and finger input is synthetic Pointer Events, like the other checks.

import { mkdtempSync, readFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { canvasBox, fakeOpenChamber, fingerDoubleTap, goBack, makeMac, openApp, openDiagram, pinch, probe, sceneOf, sleep, startBridge, stroke, until, waitStage, writePorts } from "./check-editor-diagrams.mjs"
import { checkDiagramBars } from "./check-editor-diagram-bars.mjs"
import { checkShapeMissDiagram, checkShapeResizeDiagram } from "./check-editor-shape-resize-diagram.mjs"
import { MEASURE_SCRIPT, alive, byId, client, clientPath, everything, excalidrawTool, hands, ipadContacts, measure, overlaps, textBoxOpen, pickPin, pickTool, pinColors, pixelAt, pressDown, release, selected, settle, sizeEnd, sizeValue, strokeHold, view } from "./check-editor-diagram-tools-kit.mjs"

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..")
const handLine = readFileSync(path.join(ROOT, "packages/editor/src/diagrams/hand-line.ts"), "utf8")
const STROKE_FACTOR = Number(/export const STROKE_FACTOR = ([\d.]+)/.exec(handLine)?.[1])
const PAGE_UNIT = 96 / 72

// ---- The scene ---------------------------------------------------------------

let order = 0
function element(type, id, x, y, width, height, extra = {}) {
  order += 1
  return { id, type, x, y, width, height, angle: 0, strokeColor: "#1e1e1e", backgroundColor: "transparent", fillStyle: "solid", strokeWidth: 2, strokeStyle: "solid", roughness: 0, opacity: 100, groupIds: [], frameId: null, roundness: null, seed: 100 + order, version: 1, versionNonce: 900 + order, isDeleted: false, boundElements: null, updated: 1, link: null, locked: false, index: `a${order}`, ...extra }
}

// Two boxes, an arrow between them, and a text. The hand lines come from the steps.
export function boardScene() {
  order = 0
  return sceneOf([
    element("rectangle", "box1", 100, 100, 160, 70, { backgroundColor: "#a5d8ff" }),
    element("rectangle", "box2", 420, 100, 160, 70, { backgroundColor: "#b2f2bb" }),
    element("arrow", "arrow1", 260, 135, 160, 0, { points: [[0, 0], [160, 0]], lastCommittedPoint: null, startBinding: null, endBinding: null, startArrowhead: null, endArrowhead: "arrow", elbowed: false }),
    element("text", "text1", 100, 220, 70, 25, { text: "Hello", originalText: "Hello", fontSize: 20, fontFamily: 5, textAlign: "left", verticalAlign: "top", containerId: null, autoResize: true, lineHeight: 1.25 }),
  ])
}

const line = (x1, x2, y, count = 40) => Array.from({ length: count }, (_, i) => [x1 + ((x2 - x1) * i) / (count - 1), y])
const circle = (cx, cy, r, steps = 64) => Array.from({ length: steps + 1 }, (_, i) => [cx + r * Math.cos((i / steps) * Math.PI * 2 - Math.PI / 2), cy + r * Math.sin((i / steps) * Math.PI * 2 - Math.PI / 2)])
const zigzag = (x1, x2, y, height) => [[x1, y - height], [x2, y - height / 2], [x1, y], [x2, y + height / 2], [x1, y + height], [x2, y + height * 0.9]]
// A path with extra points between the corners, so the pen sends many points.
const dense = (corners, step = 12) => corners.flatMap(([x, y], i) => {
  if (i === 0) return [[x, y]]
  const [px, py] = corners[i - 1]
  const n = Math.max(1, Math.ceil(Math.hypot(x - px, y - py) / step))
  return Array.from({ length: n }, (_, k) => [px + ((x - px) * (k + 1)) / n, py + ((y - py) * (k + 1)) / n])
})
const near = (a, b, tolerance) => Math.abs(a - b) <= tolerance
const hex = (color) => color.toLowerCase()
const mod = process.platform === "darwin" ? "Meta" : "Control"

// ---- The steps ---------------------------------------------------------------

export async function checkDiagramTools(name, browser, ctx) {
  const { expect, base, hubHttp, hubWs, shotFile } = ctx
  const problems = []
  const home = mkdtempSync(path.join(os.tmpdir(), "x-pdf-check-diagram-tools-"))
  const bridges = []
  const fakes = []
  const contexts = []
  const shot = async (page, label) => {
    const file = shotFile(`diagram-tools-${label}`)
    await page.screenshot({ path: file })
    console.log(`      screenshot ${file}`)
  }
  try {
    // 1. A fake Mac with one project and two diagrams, a fake OpenChamber and a bridge.
    const mac = makeMac("MacTools", home, { tools: { board: { title: "Board", version: 3, scene: boardScene() }, blank: { title: "Blank", version: 1, scene: sceneOf([]) } } })
    const fake = fakeOpenChamber("MacTools", [mac.folders.tools])
    await fake.start()
    fakes.push(fake)
    writePorts(mac.folders.tools, fake.port)
    bridges.push(await startBridge("MacTools", mac.root, hubHttp, hubWs))
    expect(true, `${name}: 1 a fake Mac, a fake OpenChamber and a bridge run`, `port ${fake.port}, STROKE_FACTOR ${STROKE_FACTOR}`)

    const newContext = async (options, label, init = null) => {
      const context = await browser.newContext({ ignoreHTTPSErrors: true, ...options })
      await context.addInitScript(() => {
        window.__xPdfTest = { diagramProbe: true }
        for (const method of ["setPointerCapture", "releasePointerCapture"]) {
          const original = Element.prototype[method]
          Element.prototype[method] = function (id) {
            try {
              return original.call(this, id)
            } catch {
              return undefined
            }
          }
        }
      })
      await context.addInitScript(MEASURE_SCRIPT)
      if (init) await context.addInitScript(init)
      contexts.push(context)
      return { context, label }
    }
    // X_PDF_TOOLS_SIZE=1024x736 runs steps 1 to 19 at another window size (Q-A 2:8.4 line 3).
    const [ipadWidth, ipadHeight] = (process.env.X_PDF_TOOLS_SIZE ?? "820x1180").split("x").map(Number)
    const ipad = await newContext({ hasTouch: true, viewport: { width: ipadWidth, height: ipadHeight }, deviceScaleFactor: 2 }, "ipad")
    const a = await openApp(ipad.context, base, "A", problems)
    await openDiagram(a, "MacTools", "tools", "Board")
    await sleep(800)

    // 2. The toolbar: the x-pdf tools show, the PDF-only parts and the hand line and eraser of Excalidraw do not.
    const count = (page, selector) => page.locator(`.diagram-view ${selector}:visible`).count()
    const tools = {}
    for (const tool of ["pen", "highlighter", "eraser", "lasso"]) tools[tool] = await count(a, `.view-bar [data-tool="${tool}"]`)
    const pinCount = await count(a, ".view-bar .pin")
    const sizeCount = await count(a, '.view-bar [data-action="size"]')
    expect(Object.values(tools).every((n) => n === 1) && pinCount >= 3 && sizeCount === 1, `${name}: 2 the x-pdf bar shows Pen, Highlighter, Eraser, Lasso, the pins and the size`, `${JSON.stringify(tools)}, pins ${pinCount}, size ${sizeCount}`)
    const pdfOnly = ['[data-tool="text"]', '[data-tool="select-text"]', '[data-tool="comment"]', '[data-action="picture"]', '[data-action="fit"]', '[data-action="page-number"]', '[data-action="bookmark"]', '[data-action="tool-panel"]', '[data-action="toolbar-export"]', '[data-action="lock"]', '[data-action="hide-toolbar"]', '[data-action="side-panel"]', '[data-action="back"]']
    const shownPdfOnly = []
    for (const selector of pdfOnly) if ((await count(a, `.view-bar ${selector}`)) > 0) shownPdfOnly.push(selector)
    expect(shownPdfOnly.length === 0, `${name}: 2 the PDF-only parts are hidden in the diagram bar`, shownPdfOnly.join(", ") || "none shown")
    const free = a.locator('.diagram-view label.ToolIcon:has([data-testid="toolbar-freedraw"])')
    const eraser = a.locator('.diagram-view label.ToolIcon:has([data-testid="toolbar-eraser"])')
    const rectangle = a.locator('.diagram-view label.ToolIcon:has([data-testid="toolbar-rectangle"])')
    expect((await free.count()) === 1 && !(await free.first().isVisible()) && (await eraser.count()) === 1 && !(await eraser.first().isVisible()) && (await rectangle.first().isVisible()), `${name}: 2 the hand line and eraser buttons of Excalidraw are hidden and the box button shows`)
    expect((await count(a, '[data-action="diagram-back"]')) === 1 && (await count(a, '[data-action="diagram-save"]')) === 1, `${name}: 2 Back and Save stay in the diagram bar`)
    expect((await a.locator('.diagram-view .view-bar [data-tool][aria-pressed="true"]').count()) === 0 && !(await a.getAttribute(".diagram-editor", "data-hand")), `${name}: 2 no x-pdf tool is on when a diagram opens`)
    await shot(a, "01-toolbar-ipad-light")

    // 3. The two bars never cover each other (top bar, iPad size).
    const top = await overlaps(a)
    expect(top.hits.length === 0 && top.ours.length >= 2 && top.theirs.length === 2, `${name}: 3 top bar, iPad size: the x-pdf bar and the Excalidraw bar never overlap`, `${top.ours.join(" | ")} // ${top.theirs.join(" | ")}`)

    // 5. A stylus stroke at the default size.
    const red = await pickPin(a, 1)
    await pickTool(a, "pen")
    const defaultSize = await sizeValue(a)
    const v1 = await view(a)
    const y1 = 420
    const input = clientPath(v1, line(150, 450, y1))
    const xs = [200, 250, 300, 350, 400].map((x) => client(v1, x, y1)[0])
    const cy = client(v1, 0, y1)[1]
    const liveWidths = await strokeHold(a, input, { measureAt: { y: cy, xs, color: red }, stepMs: 6 })
    await until(async () => (await hands(a)).length === 1, "one hand line is in the scene", 5000)
    const [h1] = await hands(a)
    const savedWidths = await measure(a, "static", cy, xs, red)
    const savedMean = savedWidths.reduce((s, w) => s + w, 0) / savedWidths.length
    const liveMean = liveWidths.reduce((s, w) => s + w, 0) / liveWidths.length
    expect(h1.points.length >= input.length - 1 && h1.points.length <= input.length + 1 && near(h1.points[0][0], 0, 0.01) && hex(h1.strokeColor) === hex(red) && h1.opacity === 100 && h1.roughness === 0, `${name}: 5 a stylus stroke makes one freedraw element with the points and the color of the pen`, `${h1.points.length} points of ${input.length}, color ${h1.strokeColor}, size ${defaultSize}`)
    expect(h1.pressures.length === h1.points.length && h1.pressures.every((p) => p === h1.pressures[0]) && h1.simulatePressure === false, `${name}: 5 the hand line has one pressure value and no simulated pressure`, `${h1.pressures.length} values of ${h1.pressures[0]}, simulate ${h1.simulatePressure}`)
    const spread = Math.max(...savedWidths) / Math.max(0.1, Math.min(...savedWidths))
    expect(spread <= 1.1, `${name}: 5 the saved hand line has an even width`, `widths ${savedWidths.map((w) => w.toFixed(2)).join(", ")} px, ratio ${spread.toFixed(2)}`)
    const expectedWidth = 2 * PAGE_UNIT * v1.zoom
    expect(near(liveMean, savedMean, savedMean * 0.1) && near(savedMean, expectedWidth, expectedWidth * 0.1), `${name}: 5 the live line and the saved line have the same width, as thick as a PDF pen`, `live ${liveMean.toFixed(2)} px, saved ${savedMean.toFixed(2)} px, expected ${expectedWidth.toFixed(2)} px`)
    await shot(a, "02-saved-hand-line-ipad")

    // 4. The width factor: a wide line gives a precise number.
    await sizeEnd(a, "max")
    const maxSize = await sizeValue(a)
    const y2 = 470
    const cy2 = client(v1, 0, y2)[1]
    const live2 = await strokeHold(a, clientPath(v1, line(150, 450, y2)), { measureAt: { y: cy2, xs: xs.map((x) => x), color: red }, stepMs: 6 })
    await until(async () => (await hands(a)).length === 2, "the second hand line is in the scene", 5000)
    const [, h2] = await hands(a)
    const saved2 = (await measure(a, "static", cy2, xs, red)).reduce((s, w) => s + w, 0) / xs.length
    const factor = saved2 / v1.zoom / h2.strokeWidth
    const live2Mean = live2.reduce((s, w) => s + w, 0) / live2.length
    expect(near(factor, STROKE_FACTOR, STROKE_FACTOR * 0.03), `${name}: 4 the width factor in hand-line.ts matches the line that Excalidraw draws`, `measured ${factor.toFixed(3)}, constant ${STROKE_FACTOR}, strokeWidth ${h2.strokeWidth}, size ${maxSize}`)
    expect(near(live2Mean, saved2, saved2 * 0.1), `${name}: 4 the live line and the saved line match at the largest size`, `live ${live2Mean.toFixed(2)} px, saved ${saved2.toFixed(2)} px`)
    await sizeEnd(a, "min")
    // 0.4 plus 8 steps of 0.2 is the default size 2.0 again.
    for (let i = 0; i < 8; i++) await a.locator('.diagram-view [data-action="size-plus"]:visible').first().click()

    // 7. The highlighter: opacity 40 over a box, and hold to grow.
    await pickTool(a, "highlighter")
    await strokeHold(a, clientPath(await view(a), line(90, 290, 135, 30)), { stepMs: 6 })
    await until(async () => (await hands(a)).length === 3, "the highlight is in the scene", 5000)
    const hl = (await hands(a)).at(-1)
    expect(hl.opacity === 40 && hl.type === "freedraw" && hl.strokeWidth > h1.strokeWidth * 2, `${name}: 7 a highlighter stroke makes a wide hand line at opacity 40`, `opacity ${hl.opacity}, strokeWidth ${hl.strokeWidth} (pen ${h1.strokeWidth})`)
    expect((await byId(a, "box1")).isDeleted === false && (await byId(a, "box1")).version === 1, `${name}: 7 the box under the highlight stays as it was`)
    await shot(a, "03-highlighter-over-box")
    const grownBefore = hl.strokeWidth
    await strokeHold(a, clientPath(await view(a), line(150, 300, 560, 12)), { stepMs: 8, startHoldMs: 1400 })
    await until(async () => (await hands(a)).length === 4, "the grown highlight is in the scene", 5000)
    const grown = (await hands(a)).at(-1)
    expect(grown.strokeWidth > grownBefore * 1.4, `${name}: 7 hold to grow makes a wider highlight`, `${grown.strokeWidth} against ${grownBefore}`)

    // 8. The eraser, mode Whole: a hand line goes, a box, an arrow and a text stay.
    await pickTool(a, "pen")
    await strokeHold(a, clientPath(await view(a), line(60, 620, 135, 50)), { stepMs: 6 })
    await until(async () => (await hands(a)).length === 5, "the long line is in the scene", 5000)
    const long = (await hands(a)).at(-1)
    const handsBefore = (await hands(a)).length
    const parts = { box1: await byId(a, "box1"), box2: await byId(a, "box2"), arrow1: await byId(a, "arrow1"), text1: await byId(a, "text1") }
    await pickTool(a, "eraser")
    const mode = await a.locator('.diagram-view [data-action="eraser-mode"]:visible').first().getAttribute("title")
    await strokeHold(a, clientPath(await view(a), [...line(60, 620, 135, 40), ...line(620, 100, 232, 30)]), { stepMs: 8 })
    await settle(a)
    const after = await hands(a)
    const longNow = await byId(a, long.id)
    const kept = await Promise.all(Object.keys(parts).map(async (id) => ({ id, item: await byId(a, id) })))
    expect(/^Eraser mode: whole/.test(mode ?? "") && longNow.isDeleted === true && after.length < handsBefore, `${name}: 8 eraser Whole removes the hand lines that it touches`, `${handsBefore} -> ${after.length} hand lines, mode "${mode}"`)
    expect(kept.every(({ id, item }) => item.isDeleted === false && item.version === parts[id].version && item.x === parts[id].x), `${name}: 8 a box, an arrow and a text under the eraser stay untouched`, kept.map(({ id, item }) => `${id} v${item.version}`).join(", "))
    await probe(a, "d.undo()")
    await settle(a, 300)
    expect((await hands(a)).length === handsBefore, `${name}: 8 one undo brings back everything that one rub erased`, `${(await hands(a)).length} of ${handsBefore}`)

    // 9. The eraser, mode Part: the long line becomes two lines.
    await a.locator('.diagram-view [data-action="eraser-mode"]:visible').first().click()
    const partMode = await a.locator('.diagram-view [data-action="eraser-mode"]:visible').first().getAttribute("title")
    const idsBefore9 = new Set((await hands(a)).map((e) => e.id))
    await strokeHold(a, clientPath(await view(a), dense([[500, 112], [500, 160]], 6)), { stepMs: 8 })
    await settle(a)
    const now9 = await hands(a)
    const pieces = now9.filter((e) => !idsBefore9.has(e.id))
    expect(/^Eraser mode: part/.test(partMode ?? "") && (await byId(a, long.id)).isDeleted === true && pieces.length === 2 && now9.length === idsBefore9.size + 1, `${name}: 9 eraser Part cuts one hand line into two`, `${idsBefore9.size} -> ${now9.length} hand lines, ${pieces.length} new pieces, mode "${partMode}"`)
    expect(pieces.every((e) => near(e.strokeWidth, long.strokeWidth, 1e-9) && e.opacity === long.opacity && hex(e.strokeColor) === hex(long.strokeColor)) && (await byId(a, "box2")).version === 1, `${name}: 9 the two pieces keep the color, the width and the opacity, and the box stays`)
    await shot(a, "04-eraser-part-result")
    await probe(a, "d.undo()")
    await settle(a, 300)
    expect((await byId(a, long.id)).isDeleted === false && (await hands(a)).length === idsBefore9.size, `${name}: 9 one undo brings back the whole line`)
    await a.locator('.diagram-view [data-action="eraser-mode"]:visible').first().click()

    // 10. Scribble to erase: it removes a hand line, and over a text it stays as a line.
    await pickTool(a, "pen")
    await strokeHold(a, clientPath(await view(a), line(150, 350, 620, 30)), { stepMs: 6 })
    await until(async () => (await hands(a)).length === idsBefore9.size + 1, "the line to scribble over is in the scene", 5000)
    const target = (await hands(a)).at(-1)
    await strokeHold(a, clientPath(await view(a), dense(zigzag(130, 370, 620, 14), 10)), { stepMs: 10 })
    await settle(a, 300)
    const afterScribble = await hands(a)
    expect((await byId(a, target.id)).isDeleted === true && afterScribble.length === idsBefore9.size, `${name}: 10 a scribble over a hand line removes it and leaves no mark`, `${idsBefore9.size + 1} -> ${afterScribble.length} hand lines`)
    await probe(a, "d.undo()")
    await settle(a, 300)
    expect((await byId(a, target.id)).isDeleted === false && (await hands(a)).length === idsBefore9.size + 1, `${name}: 10 one undo brings back the line that a scribble removed`)
    const before10 = (await hands(a)).length
    await strokeHold(a, clientPath(await view(a), dense(zigzag(90, 190, 232, 12), 8)), { stepMs: 10 })
    await settle(a, 300)
    expect((await hands(a)).length === before10 + 1 && (await byId(a, "text1")).isDeleted === false && (await byId(a, "text1")).version === 1, `${name}: 10 a scribble over only a text keeps the text and stays as a hand line`, `${before10} -> ${(await hands(a)).length} hand lines`)

    // 11. Hold to shape: a box, an oval and a straight line become normal Excalidraw elements.
    const handsBefore11 = (await hands(a)).length
    const rectPath = dense([[150, 300], [350, 300], [350, 380], [150, 380], [150, 302]], 14)
    await strokeHold(a, clientPath(await view(a), rectPath), { stepMs: 8, endHoldMs: 800 })
    await settle(a, 300)
    const rects = (await alive(a)).filter((e) => e.type === "rectangle" && e.id !== "box1" && e.id !== "box2")
    expect(rects.length === 1 && near(rects[0].width, 200, 12) && near(rects[0].height, 80, 12) && rects[0].roughness === 0 && rects[0].backgroundColor === "transparent", `${name}: 11 a hold at the end of a box path makes a rectangle element`, rects.map((r) => `${Math.round(r.width)}x${Math.round(r.height)} angle ${r.angle}`).join(", ") || "none")
    await strokeHold(a, clientPath(await view(a), circle(520, 340, 45)), { stepMs: 8, endHoldMs: 800 })
    await settle(a, 300)
    const ovals = (await alive(a)).filter((e) => e.type === "ellipse")
    expect(ovals.length === 1 && near(ovals[0].width, 90, 10) && near(ovals[0].height, 90, 10), `${name}: 11 a hold at the end of a round path makes an ellipse element`, ovals.map((r) => `${Math.round(r.width)}x${Math.round(r.height)}`).join(", ") || "none")
    await strokeHold(a, clientPath(await view(a), line(150, 450, 515, 25)), { stepMs: 8, endHoldMs: 800 })
    await settle(a, 300)
    const lines = (await alive(a)).filter((e) => e.type === "line")
    expect(lines.length === 1 && lines[0].points.length === 2 && near(Math.hypot(lines[0].points[1][0], lines[0].points[1][1]), 300, 12), `${name}: 11 a hold at the end of a straight stroke makes a line element`, lines.map((r) => `${r.points.length} points`).join(", ") || "none")
    expect((await hands(a)).length === handsBefore11 && rects[0].strokeColor === red, `${name}: 11 the shapes add no hand line and keep the pen color`, `${(await hands(a)).length} hand lines, shape color ${rects[0]?.strokeColor}`)
    await shot(a, "05-hold-to-shape-result")

    // 11b. The eraser removes a pen shape at its outline, never a box of the Excalidraw tools (Q-A 2:7.3).
    // Step 8 already proves that the eraser leaves a box, an arrow and a text of the Excalidraw tools.
    const toolBoxes = [await byId(a, "box1"), await byId(a, "box2")]
    const marked = [rects[0], ovals[0], lines[0]].every((e) => e?.customData?.xPdfPenShape === true) && toolBoxes.every((e) => !e.customData?.xPdfPenShape)
    expect(marked, `${name}: 11b a pen shape carries the mark and an Excalidraw box does not`)
    await pickTool(a, "eraser")
    await strokeHold(a, clientPath(await view(a), dense([[150, 320], [150, 360]], 6)), { stepMs: 8 })
    await settle(a, 300)
    expect((await byId(a, rects[0].id)).isDeleted === true && (await byId(a, ovals[0].id)).isDeleted === false && (await byId(a, lines[0].id)).isDeleted === false, `${name}: 11b a rub on the outline of a pen box removes only that box`)
    await strokeHold(a, clientPath(await view(a), dense([[515, 335], [525, 345]], 4)), { stepMs: 8 })
    await settle(a, 300)
    expect((await byId(a, ovals[0].id)).isDeleted === false, `${name}: 11b a rub inside a pen oval leaves the oval`)
    await strokeHold(a, clientPath(await view(a), dense([[300, 505], [300, 525]], 5)), { stepMs: 8 })
    await settle(a, 300)
    expect((await byId(a, lines[0].id)).isDeleted === true && toolBoxes.every((e) => e.isDeleted === false), `${name}: 11b a rub across a pen line removes the line`)
    await probe(a, "d.undo()")
    await settle(a, 300)
    await probe(a, "d.undo()")
    await settle(a, 300)
    expect((await byId(a, rects[0].id)).isDeleted === false && (await byId(a, lines[0].id)).isDeleted === false, `${name}: 11b undo brings back the erased pen shapes`)

    // 11c to 11h. The resize after hold to shape (unit 4.12, Q-A 2:12.4 line 3).
    await checkShapeResizeDiagram({ a, name, expect, shot })
    // DM-1 to DM-5. Why a hold does not snap: the lines of the hub log (unit 4.12 part C, Q-A 2:14.4).
    await checkShapeMissDiagram({ a, name, expect, shot })

    // 12. Lasso: a loop selects the parts that it touches, and Excalidraw has its selection tool after it.
    await pickTool(a, "lasso")
    const loop = circle(180, 150, 150, 40)
    await strokeHold(a, clientPath(await view(a), loop), { stepMs: 8 })
    await settle(a, 300)
    const picked = await selected(a)
    expect(picked.includes("box1") && picked.includes("arrow1") && picked.includes("text1") && !picked.includes("box2"), `${name}: 12 a lasso loop selects the parts that it touches and not the others`, picked.join(", "))
    expect((await excalidrawTool(a)) === "selection" && (await a.locator('.diagram-view .view-bar [data-tool][aria-pressed="true"]').count()) === 0 && !(await a.getAttribute(".diagram-editor", "data-hand")), `${name}: 12 after a lasso the Excalidraw selection tool is on and the x-pdf tool is off`)
    await shot(a, "06-lasso-selection")

    // 13. Switching: a tool of Excalidraw turns the x-pdf tool off. The hand line and eraser of Excalidraw never stay on.
    await pickTool(a, "pen")
    await rectangle.first().click()
    await settle(a)
    expect(!(await a.getAttribute(".diagram-editor", "data-hand")) && (await excalidrawTool(a)) === "rectangle", `${name}: 13 picking a box in Excalidraw turns the x-pdf tool off`)
    await a.locator('.diagram-view label.ToolIcon:has([data-testid="toolbar-selection"])').first().click()
    await pickTool(a, "pen")
    await a.locator('.diagram-view label.ToolIcon:has([data-testid="toolbar-selection"])').first().click()
    await settle(a)
    expect(!(await a.getAttribute(".diagram-editor", "data-hand")), `${name}: 13 picking the Excalidraw selection tool turns the x-pdf tool off`)
    await excalidrawTool(a, "freedraw")
    await settle(a)
    const afterFree = await excalidrawTool(a)
    await excalidrawTool(a, "eraser")
    await settle(a)
    const afterEraser = await excalidrawTool(a)
    expect(afterFree === "selection" && afterEraser === "selection", `${name}: 13 the hand line and the eraser of Excalidraw never stay on`, `${afterFree}, ${afterEraser}`)
    await a.evaluate(() => document.activeElement?.blur?.())
    await a.keyboard.press("p")
    await settle(a)
    expect((await a.getAttribute(".diagram-editor", "data-hand")) === "pen" && (await excalidrawTool(a)) === "selection", `${name}: 13 the key P turns the x-pdf pen on and not the pencil of Excalidraw`)
    await a.keyboard.press("e")
    await settle(a)
    expect((await a.getAttribute(".diagram-editor", "data-hand")) === "eraser" && (await excalidrawTool(a)) === "selection", `${name}: 13 the key E turns the x-pdf eraser on and not the eraser of Excalidraw`)

    // 14. Undo and redo cover the tool lines: two fingers undo, three fingers redo.
    await pickTool(a, "pen")
    const count14 = (await hands(a)).length
    await strokeHold(a, clientPath(await view(a), line(150, 400, 520, 25)), { stepMs: 6 })
    await until(async () => (await hands(a)).length === count14 + 1, "the last tool line is in the scene", 5000)
    await fingerDoubleTap(a, 2)
    await until(async () => (await hands(a)).length === count14, "a two-finger double tap undoes the last tool line", 6000)
    expect(true, `${name}: 14 a two-finger double tap undoes the last tool line`)
    await fingerDoubleTap(a, 3)
    await until(async () => (await hands(a)).length === count14 + 1, "a three-finger double tap redoes it", 6000)
    expect(true, `${name}: 14 a three-finger double tap redoes it`)

    // 15. Fingers: one finger scrolls and two zoom with the pen on. A touch never draws.
    const v15 = await probe(a, "d.state()")
    const count15 = (await alive(a)).length
    await stroke(a, [[v1.x + 300, v1.y + 700], [v1.x + 300, v1.y + 660], [v1.x + 300, v1.y + 600], [v1.x + 300, v1.y + 540]], { pointerType: "touch", pointerId: 21, stepMs: 20 })
    await sleep(400)
    const v15b = await probe(a, "d.state()")
    expect(v15.penMode === true && (v15b.scrollX !== v15.scrollX || v15b.scrollY !== v15.scrollY) && (await alive(a)).length === count15 && (await a.getAttribute(".diagram-editor", "data-hand")) === "pen", `${name}: 15 with the pen on, one finger scrolls and does not draw`, `elements ${count15} -> ${(await alive(a)).length}, scroll ${v15.scrollY.toFixed(0)} -> ${v15b.scrollY.toFixed(0)}`)
    await pinch(a, await canvasBox(a))
    const v15c = await probe(a, "d.state()")
    expect(v15c.zoom > v15b.zoom * 1.3 && (await alive(a)).length === count15, `${name}: 15 with the pen on, two fingers zoom and do not draw`, `zoom ${v15b.zoom.toFixed(2)} -> ${v15c.zoom.toFixed(2)}`)

    // 19. The event order of Safari on an iPad (Q-A 2:6.1): each contact also sends
    //     touch events. Quick pen strokes and rubs open no Excalidraw text box.
    const texts = async () => (await alive(a)).filter((e) => e.type === "text").length
    const waitFor = async (work, ms = 6000) => {
      const end = Date.now() + ms
      while (Date.now() < end && !(await work())) await sleep(150)
      return work()
    }
    await pickTool(a, "pen")
    const v19 = await view(a)
    // The scene point in the middle of the canvas, so every contact is on the screen.
    const mx = v19.w / 2 / v19.zoom - v19.scrollX
    const my = v19.h / 2 / v19.zoom - v19.scrollY
    const texts19 = await texts()
    const before19 = new Set((await hands(a)).map((e) => e.id))
    const count19 = before19.size
    const word = [-150, -70, 10].map((dx) => ({ kind: "pen", paths: [clientPath(v19, line(mx + dx, mx + dx + 50, my, 8))] }))
    await ipadContacts(a, word, { gapMs: 60 })
    await settle(a, 300)
    const new19 = (await hands(a)).filter((e) => !before19.has(e.id)).map((e) => e.id)
    const boxAfterPen = await textBoxOpen(a)
    expect(!boxAfterPen && (await texts()) === texts19 && (await hands(a)).length === count19 + 3, `${name}: 19 three quick pen strokes in the iPad event order open no text box and draw three lines`, `text box ${boxAfterPen}, texts ${texts19} -> ${await texts()}, hand lines ${count19} -> ${(await hands(a)).length}`)
    if (boxAfterPen) await a.keyboard.press("Escape")
    await pickTool(a, "eraser")
    // WHY a new view: the bar of the eraser has another height, so the canvas moves.
    const v19e = await view(a)
    const rubs = [line(mx - 160, mx - 40, my, 16), line(mx - 40, mx + 70, my, 16)].map((path) => ({ kind: "pen", paths: [clientPath(v19e, path)] }))
    await ipadContacts(a, rubs, { gapMs: 60 })
    await settle(a, 300)
    const boxAfterRub = await textBoxOpen(a)
    const lines19 = await Promise.all(new19.map((id) => byId(a, id)))
    const erased19 = lines19.filter((e) => e?.isDeleted).length
    expect(!boxAfterRub && new19.length === 3 && erased19 === 3, `${name}: 19 two quick rubs in the iPad event order erase the three lines and open no text box`, `text box ${boxAfterRub}, ${erased19} of ${new19.length} new lines erased`)
    if (boxAfterRub) await a.keyboard.press("Escape")
    // A lost pen up: the next pen contact ends the open line, and its own line draws too.
    await pickTool(a, "pen")
    const count19b = (await hands(a)).length
    const v19p = await view(a)
    await pressDown(a, clientPath(v19p, line(mx - 100, mx, my + 60, 8)), { pointerId: 81 })
    await strokeHold(a, clientPath(v19p, line(mx - 100, mx, my + 120, 8)), { pointerId: 82, stepMs: 6 })
    await settle(a, 300)
    expect((await hands(a)).length === count19b + 2, `${name}: 19 a pen contact after a lost pen up ends the old line and draws its own`, `hand lines ${count19b} -> ${(await hands(a)).length}`)
    // A two-finger double tap in the iPad event order undoes and opens no text box.
    const [tx, ty] = client(v19, mx, my - 80)
    const fingers = (count) => ({ kind: "touch", paths: Array.from({ length: count }, (_, i) => [[tx + i * 60, ty], [tx + i * 60, ty]]) })
    await ipadContacts(a, [fingers(2), fingers(2)], { gapMs: 120, stepMs: 40 })
    const undone = await waitFor(async () => (await hands(a)).length === count19b + 1)
    expect(undone && !(await textBoxOpen(a)), `${name}: 19 a two-finger double tap in the iPad event order undoes and opens no text box`, `hand lines ${count19b + 2} -> ${(await hands(a)).length}`)
    // With no x-pdf tool on, a finger still opens no text box: a finger only scrolls and zooms.
    await a.locator('.diagram-view label.ToolIcon:has([data-testid="toolbar-selection"])').first().click()
    await settle(a)
    await ipadContacts(a, [fingers(1), fingers(1)], { gapMs: 80, stepMs: 30 })
    await settle(a, 300)
    const boxAfterFinger = await textBoxOpen(a)
    expect(!boxAfterFinger && !(await a.getAttribute(".diagram-editor", "data-hand")), `${name}: 19 with no x-pdf tool on, a one-finger double tap opens no text box`)
    if (boxAfterFinger) await a.keyboard.press("Escape")
    // Two quick clicks with the pen on are two strokes, not a double click.
    await pickTool(a, "pen")
    await a.evaluate(([x, y]) => document.querySelector(".diagram-view canvas.interactive").dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, detail: 2 })), [tx, ty])
    await settle(a, 300)
    const boxAfterClick = await textBoxOpen(a)
    expect(!boxAfterClick && (await texts()) === texts19, `${name}: 19 a double click with the pen on opens no text box`)
    if (boxAfterClick) await a.keyboard.press("Escape")
    await shot(a, "12-ipad-order-no-text-box")

    // 17. The scene changes, and Save sends a version with the hand lines.
    const signature = await probe(a, "d.signature()")
    await probe(a, "d.undo()")
    await settle(a, 300)
    expect((await probe(a, "d.signature()")) !== signature, `${name}: 17 a tool line changes the scene signature`)
    await waitStage(a, "editing")
    const putsBefore = fake.log.puts.length
    await a.click('[data-action="diagram-save"]')
    await until(() => fake.log.puts.length === putsBefore + 1, "the fake OpenChamber gets the PUT", 20_000)
    const put = fake.log.puts.at(-1)
    expect(put.author === "you" && put.elements.some((e) => e.type === "freedraw") && put.elements.some((e) => e.type === "rectangle" && e.id === "box1"), `${name}: 17 Save sends a version with the hand lines and the boxes`, `${put.elements.length} elements, ${put.elements.filter((e) => e.type === "freedraw").length} hand lines`)
    // WHY the oval and the line: the rubs of step 19 at the middle of the view can erase the pen box,
    // and a save leaves deleted elements out.
    const savedMarks = put.elements.filter((e) => (e.id === ovals[0].id || e.id === lines[0].id) && e.customData?.xPdfPenShape === true).length
    expect(savedMarks === 2, `${name}: 17 the saved version keeps the mark of the pen shapes`, `${savedMarks} of 2 marked`)
    await waitStage(a, "none")

    // 18. One setting for the PDF and the diagram: the size and the color go to the same record.
    await sizeEnd(a, "max")
    const stored = await a.evaluate(() => JSON.parse(localStorage.getItem("x-pdf.tools") ?? "{}"))
    const pinsNow = await pinColors(a)
    await goBack(a)
    await openDiagram(a, "MacTools", "tools", "Board")
    const sizeAgain = await sizeValue(a)
    expect(stored.pen?.width === 8 && String(sizeAgain) === "8" && stored.pen?.color && pinsNow.length >= 3, `${name}: 18 the size and the color go to the setting of the PDF tools, and the pins are the shared ones`, `saved pen ${JSON.stringify(stored.pen)}, size after reopening ${sizeAgain}, ${pinsNow.length} pins`)

    // ---- The Mac size ---------------------------------------------------------------------------
    const macContext = await newContext({ viewport: { width: 1280, height: 800 } }, "mac")
    const m = await openApp(macContext.context, base, "M", problems)
    await openDiagram(m, "MacTools", "tools", "Blank")
    await sleep(600)
    await shot(m, "07-toolbar-mac-light")
    const mtop = await overlaps(m)
    expect(mtop.hits.length === 0 && mtop.theirs.length === 2, `${name}: 3 top bar, Mac size: the x-pdf bar and the Excalidraw bar never overlap`, `${mtop.ours.join(" | ")} // ${mtop.theirs.join(" | ")}`)

    // 6. A mouse stroke with the pen on draws the same line.
    await pickTool(m, "pen")
    const mv = await view(m)
    await strokeHold(m, clientPath(mv, line(100, 400, 200, 30)), { pointerType: "mouse", pointerId: 1, stepMs: 6 })
    await until(async () => (await hands(m)).length === 1, "the mouse line is in the scene", 5000)
    const [mh] = await hands(m)
    expect(mh.pressures.every((p) => p === mh.pressures[0]) && mh.simulatePressure === false && mh.points.length >= 28 && mh.opacity === 100, `${name}: 6 a mouse stroke with the pen on makes the same hand line`, `${mh.points.length} points, pressure ${mh.pressures[0]}`)
    await probe(m, "d.undo()")
    await settle(m, 300)
    expect((await hands(m)).length === 0, `${name}: 14 Undo of the editor removes the mouse line`)
    await probe(m, "d.redo()")
    await settle(m, 300)
    expect((await hands(m)).length === 1, `${name}: 14 Redo of the editor brings it back`)
    await m.keyboard.press(`${mod}+z`)
    await settle(m, 300)
    const afterKeyUndo = (await hands(m)).length
    await m.keyboard.press(`${mod}+Shift+z`)
    await settle(m, 300)
    expect(afterKeyUndo === 0 && (await hands(m)).length === 1, `${name}: 14 Cmd+Z and Cmd+Shift+Z undo and redo the tool line at Mac size`, `after undo ${afterKeyUndo}, after redo ${(await hands(m)).length}`)

    // 16. Dark theme: the live line and the saved line show the same color.
    await m.emulateMedia({ colorScheme: "dark" })
    await m.waitForSelector(".diagram-view .excalidraw.theme--dark", { timeout: 10_000 })
    await m.waitForSelector('.diagram-hand-layer[data-theme="dark"]', { timeout: 10_000 })
    await sleep(500)
    await sizeEnd(m, "max")
    const blue = await pickPin(m, 3)
    // WHY a fresh view: the bar changed its height with the pin and the size. An old view
    // puts the wave in the wrong place, and the pixel test then reads the background.
    const dv = await view(m)
    // WHY from the scroll: a blank scene shows its origin in the middle of the screen,
    // so a fixed scene point such as x 500 is off the screen at the Mac size.
    const waveX = -dv.scrollX + 200
    const waveY = -dv.scrollY + 250
    // WHY dense points and the middle of the first leg: Excalidraw rounds a sharp corner of
    // a hand line, so a corner point of the saved line can sit a few pixels off the live line.
    const wave = clientPath(dv, dense([[waveX, waveY], [waveX + 60, waveY + 40], [waveX + 120, waveY], [waveX + 180, waveY + 40], [waveX + 240, waveY]], 8))
    await pressDown(m, wave, { pointerType: "pen" })
    const [wx, wy] = client(dv, waveX + 30, waveY + 20)
    const liveShot = await m.screenshot()
    const livePixel = await pixelAt(m, liveShot, wx, wy)
    await shot(m, "08-live-line-mac-dark")
    await release(m)
    await until(async () => (await hands(m)).length === 2, "the dark line is in the scene", 5000)
    await sleep(300)
    const savedShot = await m.screenshot()
    const savedPixel = await pixelAt(m, savedShot, wx, wy)
    // The dark canvas is about 18,18,18. A pen line must be far from it, or the test read the background.
    const onLine = Math.max(...livePixel) > 90
    expect(onLine && livePixel.every((c, i) => Math.abs(c - savedPixel[i]) <= 8), `${name}: 16 dark theme: the live line and the saved line have the same color on the screen`, `live ${livePixel.join(",")}, saved ${savedPixel.join(",")}, pen ${blue}`)
    await shot(m, "09-saved-line-mac-dark")
    await m.emulateMedia({ colorScheme: "light" })
    await sleep(300)

    // ---- The floating toolbar ---------------------------------------------------------------------
    // WHY one context for each place: the floating place is read once at start.
    for (const [label, options, place] of [
      ["ipad", { hasTouch: true, viewport: { width: 820, height: 1180 } }, 0.02],
      ["mac", { viewport: { width: 1280, height: 800 } }, 0.02],
      ["ipad-low", { hasTouch: true, viewport: { width: 820, height: 1180 } }, 0.6],
      ["mac-low", { viewport: { width: 1280, height: 800 } }, 0.6],
    ]) {
      const low = place > 0.5
      const float = await newContext(options, `float-${label}`, `if (!localStorage.getItem("x-pdf.floating-toolbar")) localStorage.setItem("x-pdf.floating-toolbar", JSON.stringify({ enabled: true, x: 0.5, y: ${place} }))`)
      const f = await openApp(float.context, base, `F-${label}`, problems)
      await openDiagram(f, "MacTools", "tools", "Board")
      await sleep(800)
      const topBarHidden = await f.locator(".diagram-view .view-bar").evaluate((e) => e.hidden || e.getBoundingClientRect().height === 0)
      const floating = await f.locator(".diagram-view .floating-toolbar").isVisible()
      const found = await overlaps(f)
      const shift = await f.evaluate(() => getComputedStyle(document.querySelector(".diagram-editor")).getPropertyValue("--bar-shift"))
      if (low) {
        expect(topBarHidden && floating && found.hits.length === 0 && (shift.trim() === "" || shift.trim() === "0px"), `${name}: 3 floating toolbar lower on the screen, ${label.split("-")[0]} size: the Excalidraw bar stays in its place`, `shift "${shift}"`)
        continue
      }
      expect(topBarHidden && floating && found.hits.length === 0 && found.theirs.length === 2, `${name}: 3 floating toolbar at the top, ${label} size: the Excalidraw bar moves below it and they never overlap`, `top bar hidden ${topBarHidden}, shift ${shift}, ${found.ours.join(" | ")} // ${found.theirs.join(" | ")}`)
      await shot(f, `10-toolbar-floating-${label}-top`)
      await pickTool(f, "pen")
      const floatHands = (await hands(f)).length
      const fv = await view(f)
      await strokeHold(f, clientPath(fv, line(150, 350, 520, 30)), { stepMs: 6 })
      await until(async () => (await hands(f)).length === floatHands + 1, "the floating bar draws a hand line", 5000)
      expect(true, `${name}: 3 the floating toolbar draws a hand line, ${label} size`)
      if (label === "mac") {
        await f.emulateMedia({ colorScheme: "dark" })
        await f.waitForSelector(".diagram-view .excalidraw.theme--dark", { timeout: 10_000 })
        await sleep(500)
        await shot(f, "11-toolbar-floating-mac-dark")
      }
    }

    // ---- The sizes of the iPads, the pins and the pen on the floating bar (unit 4.10) ----------------
    await checkDiagramBars({ name, expect, newContext, openApp, base, problems, shot, strokeFactor: STROKE_FACTOR })
  } finally {
    for (const context of contexts) await context.close().catch(() => undefined)
    for (const bridge of bridges) await bridge.stop().catch(() => undefined)
    for (const fake of fakes) await fake.stop().catch(() => undefined)
  }
  expect(problems.length === 0, `${name}: no page errors or console errors`, problems.slice(0, 3).join(" | "))
}
