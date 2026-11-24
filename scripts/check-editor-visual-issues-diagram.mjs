import { mkdtempSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { fakeOpenChamber, makeMac, openApp, openDiagram, sceneOf, startBridge, stroke, until, waitStage, writePorts } from "./check-editor-diagrams.mjs"
import { boardScene } from "./check-editor-diagram-tools.mjs"
import { alive, client, hands, clientPath, pickTool, view } from "./check-editor-diagram-tools-kit.mjs"
import { makeTapper } from "./check-editor-pen-bars.mjs"
import { checkIssuePictureDiagram } from "./check-editor-issue-picture.mjs"
import { INIT, ROUND, SIZES, centerOf, coveredControls, dragWith, editorCanvas, layerState, pictureDifference, pictureOf, rectOf, referenceShot, reportsOnHub, sleep, toastText, waitFor } from "./check-editor-visual-issues-kit.mjs"

// The diagram steps of unit 4.11 (Q-A 2:10.2 line 1 and 2, Q-A 2:10.3 line 1 to 3):
// - P11-35 to P11-39: the round button on the diagram view, a touch on it never draws, the picture of
//   Excalidraw, and the report with the screen "Diagram view".
// - P11-41 to P11-44: pen taps with NO click on the floating bar, the top bar, Back and Save of a diagram.
//
// All on this machine, on throwaway folders: the real hub of check-editor.mjs, one FAKE OpenChamber
// server and one real bridge for one fake Mac, as in check-editor-diagram-tools.mjs.

const FLOAT = ".diagram-view .floating-toolbar"
const TOP = ".diagram-view .view-bar"
const toolIs = (page, root, tool) => async () => (await page.getAttribute(`${root} [data-tool="${tool}"]`, "aria-pressed")) === "true" && (await page.getAttribute(".diagram-editor", "data-hand")) === tool
const swatchOf = (page, root) => page.$eval(`${root} [data-action="color"]`, (el) => el.style.getPropertyValue("--swatch"))
const pinColorsOf = (page, root) => page.$$eval(`${root} .pin`, (pins) => pins.filter((pin) => pin.getClientRects().length > 0).map((pin) => pin.dataset.color))
const pickerCount = (page) => page.locator(".color-picker").count()
const sizeOf = (page, root) => page.$eval(`${root} [data-action="size"]`, (el) => Number(el.dataset.value)).catch(() => -1)

// WHY a patch of fetch and not a route: the app has a service worker here. In WebKit a route does not see a
// request that the service worker handles. The patch reads the lines of the client log in the page.
const LOG_CATCHER = `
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

async function newContext(browser, size, init) {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, hasTouch: true, viewport: size })
  await context.addInitScript(INIT)
  await context.addInitScript(LOG_CATCHER)
  if (init) await context.addInitScript(init)
  return { context }
}

async function waitLines(page, count, timeout = 15_000) {
  const lines = () => page.evaluate(() => window.__logLines.filter((line) => line.kind === "pen-tap").map((line) => line.text.split(" | ")[0]))
  await waitFor(async () => (await lines()).length >= count, timeout)
  return lines()
}

export async function checkVisualIssuesDiagram(name, browser, ctx, problems, shot) {
  const { expect, base, hubHttp, hubWs, kit } = ctx
  const hubData = kit.hubDataDir()
  const home = mkdtempSync(path.join(os.tmpdir(), "x-pdf-check-visual-issues-"))
  const contexts = []
  const bridges = []
  const fakes = []
  try {
    // WHY one diagram for each size and bar: a Save of the pen tap steps changes the diagram on the fake Mac.
    const diagrams = {}
    for (const size of SIZES) for (const part of ["floating", "top"]) diagrams[`${part}-${size.width}`] = { title: `Board ${part} ${size.width}`, version: 3, scene: boardScene() }
    const mac = makeMac("MacVI", home, { vi: { ...diagrams, blank: { title: "Blank", version: 1, scene: sceneOf([]) } } })
    const fake = fakeOpenChamber("MacVI", [mac.folders.vi])
    await fake.start()
    fakes.push(fake)
    writePorts(mac.folders.vi, fake.port)
    bridges.push(await startBridge("MacVI", mac.root, hubHttp, hubWs))
    expect(true, `${name}: P11-34b a fake Mac, a fake OpenChamber and a bridge run for the diagram steps`, `port ${fake.port}`)

    for (const size of SIZES) {
      const sizeText = `${size.width}x${size.height}`
      // ---- The floating bar: the round button, the picture, the pen taps ------------------------
      {
        const floating = `if (!localStorage.getItem("x-pdf.floating-toolbar")) localStorage.setItem("x-pdf.floating-toolbar", JSON.stringify({ enabled: true, x: 0.5, y: 0.02 }))`
        const { context } = await newContext(browser, size, floating)
        contexts.push(context)
        const page = await openApp(context, base, `F${sizeText}`, problems)
        await openDiagram(page, "MacVI", "vi", `Board floating ${size.width}`)
        await sleep(800)

        // P11-35: the round button on the diagram view.
        const box = await rectOf(page, ROUND)
        const facts = await page.evaluate((selector) => {
          const node = document.querySelector(selector)
          return node ? { label: node.getAttribute("aria-label"), width: innerWidth, height: innerHeight, noDraw: node.hasAttribute("data-no-draw"), exclude: node.hasAttribute("data-x-pdf-visual-issue-exclude") } : null
        }, ROUND)
        const exact = box && facts && Math.abs(box.width - 40) < 0.5 && Math.abs(box.height - 40) < 0.5 && Math.abs(facts.width - (box.x + box.width) - 16) < 0.5 && Math.abs(facts.height - (box.y + box.height) - 16) < 0.5
        expect(Boolean(exact) && facts.label === "Report a visual issue" && facts.noDraw && facts.exclude, `${name}: P11-35 the round button shows on the diagram view, 40 x 40 px, 16 px from the bottom and right (${sizeText})`, JSON.stringify({ box, facts }))
        const covered = await coveredControls(page)
        // WHY the help button: Excalidraw puts it in the corner of the round button. It must move, not vanish.
        const help = await rectOf(page, ".diagram-view .excalidraw .help-icon")
        expect(covered.length === 0 && help && help.width > 0 && help.x + help.width <= size.width - 56 + 0.5, `${name}: P11-36 no control of the diagram view lies under the round button, and the help button of Excalidraw moved left of it (${sizeText})`, `${covered.join(", ") || "none covered"}, help ${JSON.stringify(help)}`)
        await shot(page, `visual-issues-16-round-button-diagram-${sizeText}`)

        // P11-37: a pen, finger or mouse drag on the round button draws nothing and moves nothing.
        await pickTool(page, "pen")
        const sceneBefore = (await alive(page)).length
        const [bx, by] = await centerOf(page, ROUND)
        const reached = []
        await page.evaluate(() => {
          window.__seenDiagram = []
          for (const type of ["pointerdown", "pointerup", "touchstart", "touchend"]) document.addEventListener(type, (event) => window.__seenDiagram.push(type), true)
        })
        for (const kind of ["pen", "touch", "mouse"]) {
          await dragWith(page, kind, [bx - 6, by - 6], [bx + 6, by + 6], { pointerId: 950 })
          await waitFor(async () => (await layerState(page)) !== null, 1500)
          await page.click(ROUND)
          await waitFor(async () => (await layerState(page)) === null, 1500)
        }
        await sleep(500)
        reached.push(...(await page.evaluate(() => window.__seenDiagram)))
        expect((await alive(page)).length === sceneBefore && (await hands(page)).length === 0 && reached.length === 0, `${name}: P11-37 a pen, finger or mouse drag on the round button draws no hand line in the diagram (${sizeText})`, `elements ${sceneBefore} to ${(await alive(page)).length}, events that reached the page: ${reached.join(" ") || "none"}`)

        // P11-38: the picture of the area over Excalidraw, the same as on screen, and the report.
        // WHY the scene point (60, 60): the area then holds the two boxes, the arrow and the text of the Board scene.
        const v0 = await view(page)
        const [areaX, areaY] = client(v0, 60, 60)
        const area = { x: Math.round(areaX), y: Math.round(areaY), width: 480, height: 300 }
        const reference = await referenceShot(page, area)
        await pictureOf(page, area, "mouse", 60_000)
        const whole = await pictureDifference(page, reference)
        const canvas = await editorCanvas(page)
        expect(whole >= 0 && whole < 12 && Math.abs(canvas.width - area.width) <= 1, `${name}: P11-38 the picture of a diagram area with boxes, an arrow and text is the area as on screen (${sizeText})`, `mean difference ${whole.toFixed(2)}, canvas ${canvas.width}x${canvas.height}`)
        await shot(page, `visual-issues-17-editor-diagram-${sizeText}`)
        const comment = `The box is too close to the arrow at ${sizeText}.`
        const count = reportsOnHub(hubData).length
        await page.fill('dialog.issue-editor [data-field="issue-comment"]', comment)
        await page.click('dialog.issue-editor [data-action="issue-send"]')
        await page.waitForSelector("dialog.issue-editor", { state: "detached", timeout: 20_000 })
        const toast = await toastText(page)
        await waitFor(() => reportsOnHub(hubData).length === count + 1, 10_000)
        const stored = reportsOnHub(hubData).at(-1)?.report
        expect(toast === "Issue sent. Thank you." && stored?.screen === "Diagram view" && stored.comment === comment && stored.window.width === size.width, `${name}: P11-39 a report from the diagram view names the screen "Diagram view" (${sizeText})`, JSON.stringify({ toast, screen: stored?.screen }))

        // P12-9 to P12-11: pen ink in the picture of a diagram (unit 4.12 part D).
        await checkIssuePictureDiagram(name, page, ctx, sizeText)

        // P11-41: a pen tap with NO click runs the buttons of the floating bar of a diagram.
        {
          const { tap, state } = makeTapper(page, { pointerId: 760 })
          const pins = await pinColorsOf(page, FLOAT)
          await tap("highlighter", `${FLOAT} [data-tool="highlighter"]`, toolIs(page, FLOAT, "highlighter"))
          await tap("eraser", `${FLOAT} [data-tool="eraser"]`, toolIs(page, FLOAT, "eraser"))
          await tap("lasso", `${FLOAT} [data-tool="lasso"]`, toolIs(page, FLOAT, "lasso"))
          await tap("pen", `${FLOAT} [data-tool="pen"]`, toolIs(page, FLOAT, "pen"))
          await tap("pin", `${FLOAT} .pin[data-color="${pins[2]}"]`, async () => (await page.getAttribute(`${FLOAT} .pin[data-color="${pins[2]}"]`, "aria-pressed")) === "true" && (await swatchOf(page, FLOAT)) === pins[2])
          await tap("color open", `${FLOAT} [data-action="color"]`, async () => (await pickerCount(page)) === 1)
          const cell = await page.evaluate(() => {
            const pinned = new Set([...document.querySelectorAll(".floating-toolbar .pin")].map((pin) => pin.dataset.color))
            return [...document.querySelectorAll(".color-cell")].map((c) => c.dataset.color).find((value) => !pinned.has(value))
          })
          await tap("color cell", `.color-picker .color-cell[data-color="${cell}"]`, async () => (await swatchOf(page, FLOAT)) === cell)
          await shot(page, `visual-issues-18-pen-tap-diagram-picker-${sizeText}`)
          await tap("color close", `${FLOAT} [data-action="color"]`, async () => (await pickerCount(page)) === 0)
          await tap("size open", `${FLOAT} [data-action="floating-size"]`, async () => (await page.locator(".floating-size-popup").count()) === 1)
          const size0 = await sizeOf(page, ".floating-size-popup")
          await tap("size plus", `.floating-size-popup [data-action="size-plus"]`, async () => (await sizeOf(page, ".floating-size-popup")) > size0)
          await tap("size close", `${FLOAT} [data-action="floating-size"]`, async () => (await page.locator(".floating-size-popup").count()) === 0)
          await tap("rotate", `${FLOAT} [data-action="floating-rotate"]`, async () => (await page.getAttribute(FLOAT, "data-vertical")) === "true")
          await tap("rotate back", `${FLOAT} [data-action="floating-rotate"]`, async () => (await page.getAttribute(FLOAT, "data-vertical")) === "false")
          await tap("fold", `${FLOAT} [data-action="floating-fold"]`, async () => (await page.getAttribute(FLOAT, "data-folded")) === "true")
          await tap("unfold", `${FLOAT} [data-action="floating-unfold"]`, async () => (await page.getAttribute(FLOAT, "data-folded")) === "false")
          expect(state.failed.length === 0 && (await hands(page)).length === 0, `${name}: P11-41 a pen tap with NO click runs every floating bar button of a diagram and draws no hand line (${sizeText})`, JSON.stringify({ failed: state.failed, taps: state.taps.length }))
          const lines = await waitLines(page, state.taps.length)
          expect(lines.length === state.taps.length && lines.every((text) => /^(floating-bar|color-picker|size-popup) [a-z-]+ click=no$/.test(text)), `${name}: P11-42 the log has one line for each tap on the diagram floating bar (${sizeText})`, JSON.stringify({ expected: state.taps.length, got: lines.length, sample: lines.slice(0, 3) }))
        }
        await context.close()
      }

      // ---- The top bar, Back and Save --------------------------------------------------------------
      {
        const off = `localStorage.setItem("x-pdf.floating-toolbar", JSON.stringify({ enabled: false, x: 0.5, y: 0.02 }))`
        const { context } = await newContext(browser, size, off)
        contexts.push(context)
        const page = await openApp(context, base, `T${sizeText}`, problems)
        await openDiagram(page, "MacVI", "vi", `Board top ${size.width}`)
        await sleep(800)
        const { tap, state } = makeTapper(page, { pointerId: 770 })
        await tap("highlighter", `${TOP} [data-tool="highlighter"]`, toolIs(page, TOP, "highlighter"))
        await tap("eraser", `${TOP} [data-tool="eraser"]`, toolIs(page, TOP, "eraser"))
        await tap("lasso", `${TOP} [data-tool="lasso"]`, toolIs(page, TOP, "lasso"))
        await tap("pen", `${TOP} [data-tool="pen"]`, toolIs(page, TOP, "pen"))
        const size0 = await sizeOf(page, TOP)
        await tap("size plus", `${TOP} [data-action="size-plus"]`, async () => (await sizeOf(page, TOP)) > size0)
        const size1 = await sizeOf(page, TOP)
        await tap("size minus", `${TOP} [data-action="size-minus"]`, async () => (await sizeOf(page, TOP)) < size1)
        await tap("color open", `${TOP} [data-action="color"]`, async () => (await pickerCount(page)) === 1)
        const cell = await page.evaluate(() => {
          const pinned = new Set([...document.querySelectorAll(".view-bar .pin")].map((pin) => pin.dataset.color))
          return [...document.querySelectorAll(".color-cell")].map((c) => c.dataset.color).find((value) => !pinned.has(value))
        })
        await tap("color cell", `.color-picker .color-cell[data-color="${cell}"]`, async () => (await swatchOf(page, TOP)) === cell)
        await tap("color close", `${TOP} [data-action="color"]`, async () => (await pickerCount(page)) === 0)
        const first = (await pinColorsOf(page, TOP))[0]
        await tap("pin", `${TOP} .pin[data-color="${first}"]`, async () => (await swatchOf(page, TOP)) === first)
        expect(state.failed.length === 0 && (await hands(page)).length === 0, `${name}: P11-43 a pen tap with NO click runs the top bar buttons and the color picker of a diagram (${sizeText})`, JSON.stringify({ failed: state.failed, taps: state.taps.length }))

        // P11-44: Save and Back. A hand line makes a change to save.
        const v = await view(page)
        await stroke(page, clientPath(v, Array.from({ length: 20 }, (_, i) => [150 + i * 10, 420])), { pointerType: "pen", stepMs: 8 })
        await until(async () => (await hands(page)).length === 1, "one hand line is in the scene", 5000)
        // WHY the wait: the view records the edit after a short delay. Save is off until then.
        await waitStage(page, "editing")
        const puts = fake.log.puts.length
        const saver = makeTapper(page, { pointerId: 771 })
        await saver.tap("save", '[data-action="diagram-save"]', async () => (await page.getAttribute(".diagram-view", "data-stage")) !== "editing")
        await until(() => fake.log.puts.length > puts, "the saved diagram reaches the fake OpenChamber", 20_000)
        await sleep(1500)
        await shot(page, `visual-issues-19-pen-tap-diagram-save-${sizeText}`)
        await saver.tap("back", '[data-action="diagram-back"]', async () => (await page.locator(".file-list:not([hidden])").count()) === 1)
        expect(saver.state.failed.length === 0, `${name}: P11-44 a pen tap with NO click runs Save and Back (${sizeText})`, JSON.stringify({ failed: saver.state.failed, puts: fake.log.puts.length - puts }))
        expect(fake.log.puts.length === puts + 1, `${name}: P11-44b the pen tap on Save sends the diagram once, not twice (${sizeText})`, `puts ${fake.log.puts.length - puts}`)
        const lines = await waitLines(page, state.taps.length + saver.state.taps.length)
        const all = lines.length === state.taps.length + saver.state.taps.length && lines.every((text) => /^(top-bar|color-picker|diagram-bar) [a-z-]+ click=no$/.test(text))
        expect(all && lines.includes("diagram-bar diagram-save click=no") && lines.includes("diagram-bar diagram-back click=no"), `${name}: P11-45 the log has one line for each top bar, Save and Back tap of a diagram (${sizeText})`, JSON.stringify({ got: lines.length, sample: lines.slice(-3) }))
        await context.close()
      }
    }
  } finally {
    for (const context of contexts) await context.close().catch(() => undefined)
    for (const bridge of bridges) await bridge.stop().catch(() => undefined)
    for (const fake of fakes) await fake.stop().catch(() => undefined)
  }
}
