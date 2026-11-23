// The bar steps of unit 4.10 in a diagram (Q-A 2:8.3, Q-A 2:8.4 lines 1 to 3).
// `check-editor-diagram-tools.mjs` runs them after its own steps, with its fake Mac,
// its bridge and its helpers. Nothing here touches a real diagram.
//
// - Step 20 (line 3): the x-pdf tools and the bars at the sizes of the two iPads,
//   1024 x 736 (iPad mini 5) and 1590 x 1160 (M1 iPad): top bar, floating bar open and
//   floating bar folded. Also the width factor of step 4 at each size.
// - Step 21 (lines 1 and 2): the pins in the floating bar, a pen tap on every floating
//   button, and a pen drag of the grip.
// - Step 22 (line 2): a stuck pen. An open pen line ends when a pen contact starts on
//   the floating bar or when the canvas loses the pen, so the next tap reaches the bar.

import { goBack, openDiagram, sleep, until } from "./check-editor-diagrams.mjs"
import { penDrag, penTap } from "./check-editor-pen-tap.mjs"
import { client, clientPath, hands, measure, overlaps, pickPin, pickTool, pressDown, settle, sizeEnd, strokeHold, view } from "./check-editor-diagram-tools-kit.mjs"

const line = (x1, x2, y, count = 40) => Array.from({ length: count }, (_, i) => [x1 + ((x2 - x1) * i) / (count - 1), y])
const near = (a, b, tolerance) => Math.abs(a - b) <= tolerance
const FLOAT = ".diagram-view .floating-toolbar"
const SIZES = [
  { width: 1024, height: 736, label: "mini5-1024" },
  { width: 1590, height: 1160, label: "m1-1590" },
]

// Opens the diagram again with the floating setting that the test gives. The bars read the
// setting once, when the diagram opens.
async function openWith(page, prefs) {
  await page.evaluate((value) => {
    if (value) localStorage.setItem("x-pdf.floating-toolbar", JSON.stringify(value))
    else localStorage.removeItem("x-pdf.floating-toolbar")
  }, prefs)
  if ((await page.locator(".diagram-view").count()) > 0) await goBack(page)
  await openDiagram(page, "MacTools", "tools", "Board")
  await sleep(700)
}

const countOf = (page, selector) => page.locator(`.diagram-view ${selector}:visible`).count()

// The width of a line at the largest size, live and saved, in an empty part of the view.
// WHY a pin and a row for each size: the contexts open the same saved Board. A line from the first
// size is in the scene at the second size, so the new line needs its own color and its own place
// (Q-A 2:8.4 line 3).
async function widthAtMax(page, pin, rowShift) {
  const red = await pickPin(page, pin)
  await pickTool(page, "pen")
  await sizeEnd(page, "max")
  const v = await view(page)
  const mx = v.w / 2 / v.zoom - v.scrollX
  const my = v.h / 2 / v.zoom - v.scrollY + rowShift
  const xs = [-100, -50, 0, 50, 100].map((dx) => client(v, mx + dx, my)[0])
  const cy = client(v, 0, my)[1]
  const before = new Set((await hands(page)).map((e) => e.id))
  const live = await strokeHold(page, clientPath(v, line(mx - 150, mx + 150, my)), { measureAt: { y: cy, xs, color: red }, stepMs: 6 })
  await until(async () => (await hands(page)).some((e) => !before.has(e.id)), "the wide hand line is in the scene", 5000)
  const made = (await hands(page)).find((e) => !before.has(e.id))
  const each = await measure(page, "static", cy, xs, red)
  const saved = each.reduce((sum, w) => sum + w, 0) / xs.length
  const liveMean = live.reduce((sum, w) => sum + w, 0) / live.length
  return { factor: saved / v.zoom / made.strokeWidth, liveMean, saved, zoom: v.zoom, strokeWidth: made.strokeWidth }
}

export async function checkDiagramBars({ name, expect, newContext, openApp, base, problems, shot, strokeFactor }) {
  for (const size of SIZES) {
    const ctx = await newContext({ hasTouch: true, viewport: { width: size.width, height: size.height }, deviceScaleFactor: 1 }, `bars-${size.label}`)
    const page = await openApp(ctx.context, base, `B-${size.label}`, problems)
    const at = `${size.width} x ${size.height}`

    // 20a. The top bar.
    await openWith(page, null)
    const tools = {}
    for (const tool of ["pen", "highlighter", "eraser", "lasso"]) tools[tool] = await countOf(page, `.view-bar [data-tool="${tool}"]`)
    const topPins = await countOf(page, ".view-bar .pin")
    const found = await overlaps(page)
    expect(Object.values(tools).every((n) => n === 1) && topPins >= 6 && found.hits.length === 0 && found.theirs.length === 2, `${name}: 20 ${at}, top bar: the x-pdf tools and the pins show, and the bars never overlap the Excalidraw bar`, `${JSON.stringify(tools)}, pins ${topPins}, ${found.ours.join(" | ")} // ${found.theirs.join(" | ")}`)
    await shot(page, `diagram-bars-01-top-${size.label}`)
    const sizeIndex = SIZES.indexOf(size)
    const width = await widthAtMax(page, sizeIndex + 2, sizeIndex * 90)
    expect(near(width.factor, strokeFactor, strokeFactor * 0.03), `${name}: 20 ${at}: the width factor in hand-line.ts matches the line that Excalidraw draws at the largest size`, `measured ${width.factor.toFixed(3)}, constant ${strokeFactor}, zoom ${width.zoom.toFixed(2)}, strokeWidth ${width.strokeWidth}`)
    expect(near(width.liveMean, width.saved, width.saved * 0.1), `${name}: 20 ${at}: the live line and the saved line have the same width at the largest size`, `live ${width.liveMean.toFixed(2)} px, saved ${width.saved.toFixed(2)} px`)

    // 20b. The floating bar, open.
    const place = { enabled: true, x: 0.5, y: 0.02 }
    await openWith(page, place)
    const floatTools = {}
    for (const tool of ["pen", "highlighter", "eraser", "lasso"]) floatTools[tool] = await page.locator(`${FLOAT} [data-tool="${tool}"]:visible`).count()
    const topHidden = await page.locator(".diagram-view .view-bar").evaluate((el) => el.hidden || el.getBoundingClientRect().height === 0)
    const floatFound = await overlaps(page)
    expect(Object.values(floatTools).every((n) => n === 1) && topHidden && floatFound.hits.length === 0 && floatFound.theirs.length === 2, `${name}: 20 ${at}, floating bar open: the x-pdf tools show and no bar overlaps the Excalidraw bar`, `${JSON.stringify(floatTools)}, top bar hidden ${topHidden}, ${floatFound.ours.join(" | ")} // ${floatFound.theirs.join(" | ")}`)
    await shot(page, `diagram-bars-02-floating-open-${size.label}`)

    // 21. The pins in the floating bar, in a diagram.
    const floatPins = await page.$$eval(`${FLOAT} .pin`, (pins) => pins.filter((pin) => pin.getClientRects().length > 0).map((pin) => pin.dataset.color))
    const order = await page.evaluate(() => {
      const kids = [...document.querySelector(".diagram-view .floating-toolbar .floating-buttons").children]
      return { color: kids.findIndex((kid) => kid.matches('[data-action="color"]')), pins: kids.findIndex((kid) => kid.classList.contains("pins")) }
    })
    expect(floatPins.length >= 6 && order.color >= 0 && order.pins === order.color + 1, `${name}: 21 ${at}: the floating bar of a diagram shows the pins right after Color`, JSON.stringify({ pins: floatPins.length, order }))

    // 21. A pen tap on every floating button does its action and draws nothing.
    const handsBefore = (await hands(page)).length
    for (const stylusTouch of [false, true]) {
      const failed = []
      const tap = async (label, selector, ok) => {
        const result = await penTap(page, selector, { stylusTouch, pointerId: 730 })
        if (!result.found) return failed.push(`${label} missing`)
        if (result.covered) return failed.push(`${label} covered`)
        const end = Date.now() + 1500
        while (Date.now() < end && !(await ok())) await sleep(100)
        if (!(await ok())) failed.push(`${label} did nothing`)
      }
      const handIs = (tool) => async () => (await page.getAttribute(".diagram-editor", "data-hand")) === tool
      await tap("pen", `${FLOAT} [data-tool="pen"]`, handIs("pen"))
      await tap("highlighter", `${FLOAT} [data-tool="highlighter"]`, handIs("highlighter"))
      await tap("eraser", `${FLOAT} [data-tool="eraser"]`, handIs("eraser"))
      await tap("lasso", `${FLOAT} [data-tool="lasso"]`, handIs("lasso"))
      await tap("pen again", `${FLOAT} [data-tool="pen"]`, handIs("pen"))
      await tap("color open", `${FLOAT} [data-action="color"]`, async () => (await page.locator(".color-picker").count()) === 1)
      await tap("color close", `${FLOAT} [data-action="color"]`, async () => (await page.locator(".color-picker").count()) === 0)
      await tap("size open", `${FLOAT} [data-action="floating-size"]`, async () => (await page.locator(".floating-size-popup").count()) === 1)
      await tap("size close", `${FLOAT} [data-action="floating-size"]`, async () => (await page.locator(".floating-size-popup").count()) === 0)
      const color = floatPins[stylusTouch ? 4 : 2]
      await tap("pin", `${FLOAT} .pin[data-color="${color}"]`, async () => (await page.getAttribute(`${FLOAT} .pin[data-color="${color}"]`, "aria-pressed")) === "true")
      await tap("rotate", `${FLOAT} [data-action="floating-rotate"]`, async () => (await page.getAttribute(FLOAT, "data-vertical")) === "true")
      await tap("rotate back", `${FLOAT} [data-action="floating-rotate"]`, async () => (await page.getAttribute(FLOAT, "data-vertical")) === "false")
      await tap("fold", `${FLOAT} [data-action="floating-fold"]`, async () => (await page.getAttribute(FLOAT, "data-folded")) === "true")
      await tap("unfold", `${FLOAT} [data-action="floating-unfold"]`, async () => (await page.getAttribute(FLOAT, "data-folded")) === "false")
      const handsNow = (await hands(page)).length
      expect(failed.length === 0 && handsNow === handsBefore, `${name}: 21 ${at}: a ${stylusTouch ? "pen with a stylus Touch" : "pen"} taps every floating button of a diagram, each does its action, and no line starts`, JSON.stringify({ failed, hands: [handsBefore, handsNow] }))
    }

    // 21. A pen drag of the grip moves the bar.
    const rect = () => page.locator(FLOAT).evaluate((el) => {
      const r = el.getBoundingClientRect()
      return { x: r.x, y: r.y, inside: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight }
    })
    const r0 = await rect()
    await penDrag(page, `${FLOAT} [data-action="floating-grip"]`, -60, 140)
    const r1 = await rect()
    await penDrag(page, `${FLOAT} [data-action="floating-grip"]`, 50, -40, { stylusTouch: true })
    const r2 = await rect()
    const overBar = await overlaps(page)
    expect(r1.inside && r2.inside && near(r1.x, r0.x - 60, 3) && near(r1.y, r0.y + 140, 3) && r2.x > r1.x && r2.y < r1.y && (await hands(page)).length === handsBefore && overBar.hits.length === 0, `${name}: 21 ${at}: a pen drag of the grip moves the bar of a diagram, draws nothing, and the bar stays off the Excalidraw bar`, JSON.stringify({ r0, r1, r2, hits: overBar.hits }))
    await shot(page, `diagram-bars-03-pen-moved-${size.label}`)

    // 20c. The floating bar, folded.
    await openWith(page, { ...place, folded: true })
    const dot = await page.locator(`${FLOAT} .floating-unfold`).isVisible()
    const foldedFound = await overlaps(page)
    expect(dot && foldedFound.hits.length === 0 && foldedFound.theirs.length === 2, `${name}: 20 ${at}, floating bar folded: a round button shows and no bar overlaps the Excalidraw bar`, `${foldedFound.ours.join(" | ")} // ${foldedFound.theirs.join(" | ")}`)
    await shot(page, `diagram-bars-04-floating-folded-${size.label}`)
    await page.click(`${FLOAT} .floating-unfold`)
    await sleep(300)
    const unfolded = (await page.getAttribute(FLOAT, "data-folded")) === "false" && (await page.locator(`${FLOAT} [data-tool="pen"]:visible`).count()) === 1
    const afterFound = await overlaps(page)
    expect(unfolded && afterFound.hits.length === 0, `${name}: 20 ${at}: a tap on the round button unfolds the bar and the bars stay apart`, `${afterFound.ours.join(" | ")} // ${afterFound.theirs.join(" | ")}`)

    // 22. A stuck pen (once, at the first size). The pen goes down on the canvas and its up is lost.
    if (size === SIZES[0]) {
      await pickTool(page, "pen")
      const v = await view(page)
      const mx = v.w / 2 / v.zoom - v.scrollX
      const my = v.h / 2 / v.zoom - v.scrollY
      const base0 = (await hands(page)).length
      await pressDown(page, clientPath(v, line(mx - 100, mx + 60, my + 40, 12)), { pointerId: 83, stepMs: 6 })
      await settle(page, 100)
      const open = (await hands(page)).length === base0
      await penTap(page, `${FLOAT} [data-tool="highlighter"]`, { pointerId: 83 })
      await settle(page, 300)
      const ended = (await hands(page)).length === base0 + 1
      const tool1 = (await page.getAttribute(".diagram-editor", "data-hand")) === "highlighter"
      expect(open && ended && tool1, `${name}: 22 a pen contact on the floating bar ends the open pen line, and the tap does its action`, `line open before the tap ${open}, hand lines ${base0} -> ${(await hands(page)).length}, tool ${await page.getAttribute(".diagram-editor", "data-hand")}`)
      // A lost capture: the browser takes the pen away from the canvas.
      await pickTool(page, "pen")
      await pressDown(page, clientPath(v, line(mx - 100, mx + 60, my + 80, 12)), { pointerId: 84, stepMs: 6 })
      await settle(page, 100)
      const base1 = (await hands(page)).length
      await page.evaluate(() => document.querySelector(".diagram-view canvas.interactive").dispatchEvent(new PointerEvent("lostpointercapture", { pointerId: 84, pointerType: "pen", bubbles: false })))
      await settle(page, 300)
      expect((await hands(page)).length === base1 + 1, `${name}: 22 a lost pen capture ends the open pen line`, `hand lines ${base1} -> ${(await hands(page)).length}`)
      // The next pen tap on the bar goes to the bar, and the next stroke on the canvas still draws.
      const tapped = await penTap(page, `${FLOAT} [data-tool="eraser"]`, { pointerId: 85 })
      await settle(page, 200)
      const eraserOn = (await page.getAttribute(".diagram-editor", "data-hand")) === "eraser"
      await pickTool(page, "pen")
      const base2 = (await hands(page)).length
      const v2 = await view(page)
      await strokeHold(page, clientPath(v2, line(mx - 100, mx + 60, my - 60, 12)), { pointerId: 86, stepMs: 6 })
      await until(async () => (await hands(page)).length === base2 + 1, "a stroke draws after the stuck pen", 5000)
      expect(tapped.found && !tapped.covered && eraserOn, `${name}: 22 a later pen tap on the bar reaches the bar, and drawing still works`, `eraser on ${eraserOn}`)
    }
    await ctx.context.close()
  }
}
