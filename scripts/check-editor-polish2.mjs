// The browser steps of unit 1.6 (polish 2): the icon toolbar, the fold, the
// choice of toolbar buttons, the color picker with pins, the themes, the select
// mode of the Pages tab and the nested page menu. check-editor.mjs runs them
// after the steps of unit 2.1, once for each browser, and passes its helpers.
//
// WHY a separate file: check-editor.mjs is long. These steps need only the
// helpers that it passes in `kit`.

import { makeTestPdf } from "../packages/editor/make-test-pdf.mjs"

const THEMES = ["light", "dark", "sepia", "solarized-light", "solarized-dark", "nord", "high-contrast"]

const rgb = (hex) => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16))
const near = (a, b, tolerance) => a.length >= 3 && b.length >= 3 && [0, 1, 2].every((i) => Math.abs(a[i] - b[i]) <= tolerance)

export async function checkPolish2(name, page, shot, kit) {
  const { expect, drag, dragPage, inkOf, pdfNonWhite, pageIds, thumbIds, strokesOf, pageData, positionLabel, goToNumber, ensureSide, thumbMenu, answerAsk, isShown, toolbarRows, waitPageRendered, mouseDragThumb } = kit
  const wide = name !== "webkit"
  const home = wide ? { width: 1180, height: 820 } : { width: 768, height: 1024 }
  const row = (fileName) => `.row.file[data-name="${fileName}"]`
  const waitAnyRendered = () => page.waitForSelector('.page[data-rendered="1"]', { timeout: 20_000 })
  const count = () => page.evaluate(() => document.querySelectorAll(".content .page").length)
  const waitCount = (n) => page.waitForFunction((n) => document.querySelectorAll(".content .page").length === n, n, { timeout: 5000 })
  const waitStrokesOf = (id, n) => page.waitForFunction(([id, n]) => document.querySelector(`.page[data-page-id="${id}"]`)?.dataset.strokes === String(n), [id, n], { timeout: 5000 })
  const reload = async () => {
    await page.reload()
    await page.waitForSelector("body[data-ready='1']", { timeout: 20_000 })
    await waitAnyRendered()
  }
  const backToList = async () => {
    await page.click('[data-action="back"]')
    await page.waitForSelector(".list-bar", { state: "visible" })
  }
  const openFile = async (fileName) => {
    await page.click(`${row(fileName)} .row-main`)
    await waitAnyRendered()
  }
  const addFile = async (fileName, texts) => {
    const buffer = makeTestPdf({ pages: texts.map((text) => ({ lines: [text, "Some text on the page"] })) })
    await page.setInputFiles("input.file-input", { name: `${fileName}.pdf`, mimeType: "application/pdf", buffer })
    await page.waitForSelector(row(fileName))
  }
  const openSettings = async (section) => {
    await page.click('[data-action="settings"]:visible')
    await page.waitForSelector(".settings-dialog[open]")
    await page.click(`.settings-tab[data-section="${section}"]`)
  }
  const closeSettings = async () => {
    await page.keyboard.press("Escape")
    await page.waitForFunction(() => !document.querySelector(".settings-dialog[open]"), null, { timeout: 3000 })
  }
  const visibleButtons = () =>
    page.evaluate(() =>
      [...document.querySelectorAll(".view-bar button")]
        .filter((b) => b.getClientRects().length > 0)
        .map((b) => ({ id: b.dataset.action ?? b.dataset.tool ?? b.className, label: b.getAttribute("aria-label") ?? "", title: b.getAttribute("title") ?? "", text: (b.textContent ?? "").trim(), page: b.classList.contains("page-number") })),
    )
  const swatch = () => page.evaluate(() => getComputedStyle(document.querySelector(".color-button")).getPropertyValue("--swatch").trim())
  // WHY only the shown pins: the hidden floating bar holds its own copy of the pins since unit 4.10 (Q-A 2:8.4).
  const pins = () => page.$$eval(".pin", (nodes) => nodes.filter((n) => n.getClientRects().length > 0).map((n) => n.dataset.color))
  const pickerOpen = () => isShown(page, ".color-picker")
  const openPicker = async () => {
    if (!(await pickerOpen())) await page.click(".color-button")
    await page.waitForSelector(".color-picker", { state: "visible" })
  }
  const closePicker = async () => {
    if (await pickerOpen()) await page.keyboard.press("Escape")
    await page.waitForFunction(() => { const p = document.querySelector(".color-picker"); return !p || p.getClientRects().length === 0 }, null, { timeout: 3000 })
  }
  // The pixel with the most alpha near a page fraction of the ink canvas.
  const inkColor = (id, [fx, fy]) =>
    page.evaluate(
      ({ id, fx, fy }) => {
        const canvas = window.inkCanvas(`.page[data-page-id="${id}"]`)
        if (!canvas || canvas.width === 0) return null
        const data = window.readPixels(canvas)
        const cx = Math.round(fx * canvas.width)
        const cy = Math.round(fy * canvas.height)
        let best = null
        for (let y = cy - 6; y <= cy + 6; y++)
          for (let x = cx - 6; x <= cx + 6; x++) {
            if (x < 0 || y < 0 || x >= canvas.width || y >= canvas.height) continue
            const at = (y * canvas.width + x) * 4
            if (data[at + 3] > 0 && (best === null || data[at + 3] > best[3])) best = [data[at], data[at + 1], data[at + 2], data[at + 3]]
          }
        return best
      },
      { id, fx, fy },
    )
  const stroke = async (id, y, pointerId) => {
    await dragPage(page, id, { pointerType: "pen", pointerId, from: [0.2, y], to: [0.8, y] })
    await page.waitForTimeout(150)
  }
  // A press of 650 ms on an element, with Pointer Events of one type. A stylus or
  // a finger on the iPad sends no click after a long press, so the press ends with
  // a pointerup only.
  const holdOn = (selector, pointerType) =>
    page.evaluate(
      async ({ selector, pointerType }) => {
        const el = document.querySelector(selector)
        const box = el.getBoundingClientRect()
        const init = { bubbles: true, cancelable: true, pointerId: 91, pointerType, isPrimary: true, clientX: box.left + box.width / 2, clientY: box.top + box.height / 2, width: 1, height: 1, button: 0 }
        el.dispatchEvent(new PointerEvent("pointerdown", { ...init, buttons: 1 }))
        await new Promise((r) => setTimeout(r, 650))
        el.dispatchEvent(new PointerEvent("pointerup", { ...init, buttons: 0 }))
        await new Promise((r) => setTimeout(r, 100))
      },
      { selector, pointerType },
    )

  // ---- Setup ---------------------------------------------------------------
  if (!(await isShown(page, ".list-bar"))) await backToList()
  await page.setViewportSize(home)
  await addFile("polish2-4-pages", ["Polish one", "Polish two", "Polish three", "Polish four"])
  await openFile("polish2-4-pages")
  await goToNumber(page, 1)

  // 39. The icon toolbar. Every button has an icon, a name in aria-label and
  // title. The bar has 1 row at 1180 and 1200 px and at most 2 rows at 768 px.
  const rowsAt = async (width, height) => {
    await page.setViewportSize({ width, height })
    await page.waitForTimeout(300)
    return toolbarRows(page)
  }
  const rows1180 = await rowsAt(1180, 820)
  await shot(page, "p2-toolbar-1180")
  const rows1200 = await rowsAt(1200, 800)
  const rows768 = await rowsAt(768, 1024)
  await shot(page, "p2-toolbar-768")
  await page.setViewportSize(home)
  await page.waitForTimeout(300)
  const buttons39 = await visibleButtons()
  const ids39 = buttons39.map((b) => b.id)
  const wanted39 = ["side-panel", "back", "pen", "highlighter", "eraser", "undo", "redo", "fit", "page-number", "bookmark", "tool-panel", "color", "lock", "settings", "fold-toolbar", "hide-toolbar"]
  const missing39 = wanted39.filter((id) => !ids39.includes(id))
  const noName39 = buttons39.filter((b) => b.label === "" || b.title === "").map((b) => b.id)
  const words39 = buttons39.filter((b) => b.text !== "" && !b.page && !["size-minus", "size-plus"].includes(b.id)).map((b) => `${b.id}:${b.text}`)
  const sync39 = await page.evaluate(() => {
    const el = document.querySelector(".view-bar .sync-status")
    return el ? { label: el.getAttribute("aria-label"), title: el.getAttribute("title"), text: (el.textContent ?? "").trim(), state: el.dataset.state } : null
  })
  const pressed39 = await page.evaluate(() => ({ pen: document.querySelector('[data-tool="pen"]').getAttribute("aria-pressed"), highlighter: document.querySelector('[data-tool="highlighter"]').getAttribute("aria-pressed") }))
  const slider39 = await page.getAttribute(".size-slider", "aria-label")
  expect(rows1180 <= 2 && rows1200 <= 2 && rows768 <= 2, `${name}: 39a the toolbar has at most 2 rows at 1180, 1200 and 768 px, with the longer slider`, `rows: 1180 px ${rows1180}, 1200 px ${rows1200}, 768 px ${rows768}`)
  expect(missing39.length === 0 && noName39.length === 0 && words39.length === 0 && slider39 === "Size", `${name}: 39b every toolbar button has an icon only, with an aria-label and a title`, `${buttons39.length} buttons, missing [${missing39}], no name [${noName39}], words [${words39}], slider "${slider39}"`)
  expect(sync39 !== null && ["Synced", "Syncing", "Offline"].includes(sync39.label) && sync39.title === sync39.label && sync39.text === "" && pressed39.pen === "true" && pressed39.highlighter === "false", `${name}: 39c the sync status is a dot with its word in the title, and the chosen tool is marked`, `${JSON.stringify(sync39)}, pressed ${JSON.stringify(pressed39)}`)

  // 40. Fold: the small bar has the current tool, its color, Undo and the
  // unfold button. Unfold brings the full bar back. The state stays after a reload.
  const full40 = await page.evaluate(() => { const b = document.querySelector(".view-bar").getBoundingClientRect(); return { w: Math.round(b.width), h: Math.round(b.height) } })
  await page.click('[data-action="fold-toolbar"]')
  await page.waitForFunction(() => document.querySelector(".view-bar")?.classList.contains("folded"))
  await page.waitForTimeout(200)
  const folded40 = (await visibleButtons()).map((b) => b.id).sort()
  const small40 = await page.evaluate(() => { const b = document.querySelector(".view-bar").getBoundingClientRect(); return { w: Math.round(b.width), h: Math.round(b.height) } })
  await shot(page, "p2-toolbar-folded")
  expect(folded40.join(",") === "color,fold-toolbar,pen,undo" && small40.w < full40.w / 2 && small40.h <= full40.h, `${name}: 40a the folded bar shows the tool, its color, Undo and the unfold button, and is smaller than the full bar`, `buttons ${folded40}, folded ${JSON.stringify(small40)}, full ${JSON.stringify(full40)}`)
  await reload()
  const stillFolded40 = await page.evaluate(() => document.querySelector(".view-bar")?.classList.contains("folded") ?? false)
  expect(stillFolded40, `${name}: 40b the folded bar stays after a reload`)
  await page.click('[data-action="fold-toolbar"]')
  await page.waitForFunction(() => !document.querySelector(".view-bar")?.classList.contains("folded"))
  const back40 = await isShown(page, '[data-action="redo"]')
  const hideStill40 = await isShown(page, '[data-action="hide-toolbar"]')
  expect(back40 && hideStill40, `${name}: 40c Unfold brings the full toolbar back, and the hide button stays`, `redo ${back40}, hide ${hideStill40}`)

  // 41. Settings, Toolbar: uncheck Redo and Bookmark. Shortcuts keep working.
  // Files and the cog cannot be unchecked. Reset brings all back.
  await openSettings("toolbar")
  await page.fill('[data-action="settings-search"]', "toolbar")
  const found41 = await page.$$eval(".settings-pane .settings-block", (nodes) => nodes.map((n) => n.dataset.section).join(","))
  await page.fill('[data-action="settings-search"]', "bookmark")
  const foundWord41 = await page.$$eval(".settings-pane .settings-block", (nodes) => nodes.map((n) => n.dataset.section).join(","))
  await page.fill('[data-action="settings-search"]', "")
  expect(found41.split(",").includes("toolbar") && foundWord41 === "toolbar", `${name}: 41a the Settings search finds Toolbar, also by the name of a button`, `"toolbar" shows ${found41}, "bookmark" shows ${foundWord41}`)
  const always41 = await page.evaluate(() => ["files", "settings"].map((id) => { const i = document.querySelector(`input[data-button="${id}"]`); return i ? { id, checked: i.checked, disabled: i.disabled } : null }))
  const note41 = (await page.textContent('.settings-body[data-section="toolbar"]')) ?? ""
  const rows41 = await page.$$eval('.settings-body[data-section="toolbar"] input[data-button]', (nodes) => nodes.length)
  expect(always41.every((x) => x && x.checked && x.disabled) && note41.includes("Files and Settings stay shown.") && rows41 === 24, `${name}: 41b Files and the cog stay checked, and all 24 buttons are listed`, `${JSON.stringify(always41)}, ${rows41} rows`)
  await page.uncheck('input[data-button="redo"]')
  await page.uncheck('input[data-button="bookmark"]')
  await shot(page, "p2-settings-toolbar")
  await closeSettings()
  const gone41 = !(await isShown(page, '[data-action="redo"]')) && !(await isShown(page, '[data-action="bookmark"]')) && (await isShown(page, '[data-action="undo"]'))
  expect(gone41, `${name}: 41c an unchecked button leaves the toolbar`)
  await stroke("p1", 0.1, 71)
  await waitStrokesOf("p1", 1)
  await page.keyboard.press("Meta+z")
  await waitStrokesOf("p1", 0)
  const undone41 = await strokesOf(page, "p1")
  await page.keyboard.press("Meta+Shift+z")
  await waitStrokesOf("p1", 1)
  const redone41 = await strokesOf(page, "p1")
  expect(undone41 === 0 && redone41 === 1, `${name}: 41d Cmd+Z and Cmd+Shift+Z work with Undo and Redo hidden`, `undo ${undone41}, redo ${redone41}`)
  await reload()
  const keeps41 = !(await isShown(page, '[data-action="redo"]')) && !(await isShown(page, '[data-action="bookmark"]'))
  await openSettings("toolbar")
  await page.click('[data-action="toolbar-reset"]')
  await closeSettings()
  const reset41 = (await isShown(page, '[data-action="redo"]')) && (await isShown(page, '[data-action="bookmark"]'))
  expect(keeps41 && reset41, `${name}: 41e the choice stays after a reload, and Reset shows all buttons again`, `after reload hidden ${keeps41}, after Reset shown ${reset41}`)

  // 42. The color picker and the pins.
  const startPins = await pins()
  expect(startPins.length === 6 && !(await pickerOpen()), `${name}: 42a the pen starts with 6 pinned colors and one color button`, `pins ${startPins}`)
  await openPicker()
  const cells = await page.$$eval(".color-cell", (nodes) => nodes.map((n) => n.dataset.color))
  const gridColor = cells.find((c) => !startPins.includes(c))
  await page.click(`.color-cell[data-color="${gridColor}"]`)
  const afterGrid = await swatch()
  await closePicker()
  await stroke("p1", 0.2, 72)
  const grid42 = await inkColor("p1", [0.5, 0.2])
  expect(cells.length === 24 && afterGrid === gridColor && grid42 !== null && grid42[3] === 255 && near(grid42, rgb(gridColor), 3), `${name}: 42b a color of the grid becomes the color of the pen and of the next stroke`, `${cells.length} cells, color ${afterGrid}, stroke pixel ${JSON.stringify(grid42)}, wanted ${gridColor}`)
  await openPicker()
  const custom = "#12ab34"
  await page.evaluate((value) => {
    const input = document.querySelector(".color-input")
    input.value = value
    input.dispatchEvent(new Event("input", { bubbles: true }))
    input.dispatchEvent(new Event("change", { bubbles: true }))
  }, custom)
  const afterInput = await swatch()
  await page.click(".color-pin")
  await page.waitForSelector(`.pin[data-color="${custom}"]`)
  const pinned42 = await pins()
  const pinLabel = await page.textContent(".color-pin")
  await shot(page, "p2-color-picker")
  await closePicker()
  await stroke("p1", 0.3, 73)
  const input42 = await inkColor("p1", [0.5, 0.3])
  expect(afterInput === custom && pinned42.length === 7 && pinned42.at(-1) === custom && pinLabel.trim() === "Pinned" && input42 !== null && near(input42, rgb(custom), 3), `${name}: 42c a color of the color input draws, and Pin adds it to the bar`, `color ${afterInput}, pins ${pinned42.length}, button "${pinLabel}", stroke pixel ${JSON.stringify(input42)}`)
  await page.click('.pin[data-color="#1f4fbf"]')
  const tap42 = await swatch()
  expect(tap42 === "#1f4fbf", `${name}: 42d a tap on a pin picks its color`, tap42)
  await page.click(`.pin[data-color="${custom}"]`, { button: "right" })
  await page.waitForFunction((c) => !document.querySelector(`.pin[data-color="${c}"]`), custom, { timeout: 3000 })
  const rightClick42 = await pins()
  expect(rightClick42.length === 6 && (await swatch()) === "#1f4fbf", `${name}: 42e a right-click removes a pin and keeps the color`, `pins ${rightClick42.length}, color ${await swatch()}`)
  // Pin the color again, then a long press removes it and keeps the current color.
  await openPicker()
  await page.click(`.color-cell[data-color="${gridColor}"]`)
  await page.click(".color-pin")
  await closePicker()
  await page.click('.pin[data-color="#d62828"]')
  const box42 = await page.locator(`.pin[data-color="${gridColor}"]:visible`).boundingBox()
  await page.mouse.move(box42.x + box42.width / 2, box42.y + box42.height / 2)
  await page.mouse.down()
  await page.waitForTimeout(650)
  await page.mouse.up()
  await page.waitForTimeout(200)
  const mouseHold42 = { pins: (await pins()).length, color: await swatch() }
  await openPicker()
  await page.click(`.color-cell[data-color="${gridColor}"]`)
  await page.click(".color-pin")
  await closePicker()
  await page.click('.pin[data-color="#d62828"]')
  await holdOn(`.pin[data-color="${gridColor}"]`, "pen")
  const penHold42 = { pins: (await pins()).length, color: await swatch() }
  expect(mouseHold42.pins === 6 && mouseHold42.color === "#d62828" && penHold42.pins === 6 && penHold42.color === "#d62828", `${name}: 42f a long press (mouse and stylus) removes a pin and does not pick its color`, `mouse ${JSON.stringify(mouseHold42)}, stylus ${JSON.stringify(penHold42)}`)
  // The limit of 12 pins.
  await openPicker()
  for (const color of cells) {
    if ((await pins()).length >= 12) break
    await page.click(`.color-cell[data-color="${color}"]`)
    if (await page.isEnabled(".color-pin")) await page.click(".color-pin")
  }
  // A color that is not a pin shows the limit note. A pinned color shows "Pinned".
  const nowPinned42 = await pins()
  const spare42 = cells.find((color) => !nowPinned42.includes(color))
  if (spare42) await page.click(`.color-cell[data-color="${spare42}"]`)
  const full42 = { pins: (await pins()).length, note: ((await page.textContent(".color-note")) ?? "").trim(), disabled: await page.isDisabled(".color-pin") }
  await closePicker()
  for (const color of await pins()) if (!startPins.includes(color)) await page.click(`.pin[data-color="${color}"]`, { button: "right" })
  const restored42 = await pins()
  expect(full42.pins === 12 && full42.note === "12 pins at most. Remove one first." && full42.disabled && restored42.join() === startPins.join(), `${name}: 42g the pen keeps at most 12 pins and says so, and the start pins come back`, `full ${JSON.stringify(full42)}, after removal ${restored42.length} pins`)
  // The highlighter has its own pins and its own color. It stays see-through.
  await page.click('[data-tool="highlighter"]')
  const markPins = await pins()
  await openPicker()
  await page.click(`.color-cell[data-color="${cells[9]}"]`)
  await page.click(".color-pin")
  await closePicker()
  const markPinned = await pins()
  await dragPage(page, "p1", { pointerType: "pen", pointerId: 74, from: [0.2, 0.4], to: [0.8, 0.4] })
  await page.waitForTimeout(150)
  const mark42 = await inkColor("p1", [0.5, 0.4])
  await page.click('[data-tool="pen"]')
  const penAgain = await pins()
  expect(markPins.length === 3 && markPinned.length === 4 && markPinned.at(-1) === cells[9] && penAgain.join() === startPins.join() && mark42 !== null && mark42[3] > 30 && mark42[3] < 200 && near(mark42, rgb(cells[9]), 6), `${name}: 42h the highlighter has its own pins and a see-through stroke in a picked color`, `highlighter pins ${markPins.length} -> ${markPinned.length}, pen pins ${penAgain.length}, stroke pixel ${JSON.stringify(mark42)}`)
  await page.click('[data-tool="highlighter"]')
  await openPicker()
  await shot(page, "p2-color-picker-highlighter")
  await closePicker()
  await page.click(`.pin[data-color="${cells[9]}"]`, { button: "right" })
  await page.click('[data-tool="pen"]')

  // 43. Themes. The frame changes, the PDF page, a template page and the ink do not.
  await backToList()
  await addFile("polish2-theme", ["Theme page"])
  await openFile("polish2-theme")
  await goToNumber(page, 1)
  await stroke("p1", 0.3, 75)
  await thumbMenu(page, "p1", "add-lined")
  await waitCount(2)
  const lined43 = (await pageIds(page))[1]
  await page.click('[data-action="side-panel"]').catch(() => undefined)
  const paper = async () => {
    await goToNumber(page, 1)
    await waitPageRendered(page, "p1")
    const first = { white: await pdfNonWhite(page, "p1"), ink: (await inkOf(page, "p1")).pixels, color: await inkColor("p1", [0.5, 0.3]) }
    await goToNumber(page, 2)
    await waitPageRendered(page, lined43)
    const second = { lines: await pdfNonWhite(page, lined43) }
    const backgrounds = await page.evaluate((id) => [getComputedStyle(document.querySelector('.page[data-page-id="p1"]')).backgroundColor, getComputedStyle(document.querySelector(`.page[data-page-id="${id}"]`)).backgroundColor], lined43)
    return JSON.stringify({ ...first, ...second, backgrounds })
  }
  const frame = () => page.evaluate(() => ({ theme: document.documentElement.dataset.theme, bar: getComputedStyle(document.querySelector(".view-bar")).backgroundColor, area: getComputedStyle(document.querySelector(".scroller")).backgroundColor }))
  const setTheme = async (value) => {
    await openSettings("display")
    await page.selectOption('[data-setting="theme"]', value)
    await closeSettings()
  }
  await openSettings("display")
  const options43 = await page.$$eval('[data-setting="theme"] option', (nodes) => nodes.map((n) => `${n.value}=${n.textContent}`).join(","))
  const default43 = await page.inputValue('[data-setting="theme"]')
  await closeSettings()
  expect(default43 === "system" && options43 === "system=System,light=Light,dark=Dark,sepia=Sepia,solarized-light=Solarized light,solarized-dark=Solarized dark,nord=Nord,high-contrast=High contrast", `${name}: 43a Settings, Display has the theme choice with System as the default`, `default ${default43}, options ${options43}`)
  const base43 = await paper()
  const bars = new Map()
  const same = []
  for (const theme of THEMES) {
    await setTheme(theme)
    const now = await frame()
    bars.set(theme, `${now.bar}|${now.area}`)
    const after = await paper()
    same.push(after === base43)
    await goToNumber(page, 1)
    await shot(page, `p2-theme-${theme}-view`)
    await backToList()
    await shot(page, `p2-theme-${theme}-list`)
    await openFile("polish2-theme")
    expect(now.theme === theme, `${name}: 43b the ${theme} theme sets data-theme`, `${now.theme}`)
  }
  expect(new Set(bars.values()).size === THEMES.length, `${name}: 43c each theme has its own toolbar and area color`, [...bars].map(([t, c]) => `${t} ${c}`).join("; "))
  expect(same.every(Boolean), `${name}: 43d the PDF page, the template page and the ink look the same in every theme`, `${same.filter(Boolean).length} of ${THEMES.length} equal ${base43.slice(0, 160)}`)
  // System follows the mode of the device and changes at once.
  await setTheme("system")
  await page.emulateMedia({ colorScheme: "dark" })
  await page.waitForFunction(() => document.documentElement.dataset.theme === "dark", null, { timeout: 3000 })
  const dark43 = await frame()
  await page.emulateMedia({ colorScheme: "light" })
  await page.waitForFunction(() => document.documentElement.dataset.theme === "light", null, { timeout: 3000 })
  const light43 = await frame()
  await setTheme("light")
  await page.emulateMedia({ colorScheme: "dark" })
  await page.waitForTimeout(300)
  const fixed43 = (await frame()).theme
  await page.emulateMedia({ colorScheme: null })
  expect(dark43.theme === "dark" && light43.theme === "light" && dark43.bar !== light43.bar && fixed43 === "light", `${name}: 43e System follows the dark or light mode of the device and a chosen theme does not`, `dark ${dark43.theme} ${dark43.bar}, light ${light43.theme} ${light43.bar}, Light with a dark device ${fixed43}`)
  await setTheme("nord")
  await reload()
  const nord43 = (await frame()).theme
  await setTheme("system")
  expect(nord43 === "nord", `${name}: 43f the theme stays after a reload`, nord43)
  await backToList()

  // 44. The select mode of the Pages tab.
  await openFile("polish2-4-pages")
  await goToNumber(page, 1)
  const had44 = await strokesOf(page, "p1")
  await stroke("p1", 0.5, 76)
  await waitStrokesOf("p1", had44 + 1)
  await goToNumber(page, 2)
  await stroke("p2", 0.5, 77)
  await waitStrokesOf("p2", 1)
  await goToNumber(page, 1)
  const base44 = [await strokesOf(page, "p1"), await strokesOf(page, "p2")]
  await ensureSide(page)
  const modeButton = '[data-action="select-pages"]'
  const countText = async () => ((await page.textContent(".select-count")) ?? "").trim()
  const thumb = (id) => `.pages-tab .thumb-item[data-page-id="${id}"]`
  const mark = (id) => page.click(`${thumb(id)} .thumb-slot`)
  const marked = () => page.$$eval(".pages-tab .thumb-item[data-marked='true']", (nodes) => nodes.map((n) => n.dataset.pageId))
  await page.click(modeButton)
  await page.waitForSelector(".select-bar", { state: "visible" })
  const empty44 = { count: await countText(), copy: await page.isDisabled('[data-action="select-copy"]'), del: await page.isDisabled('[data-action="select-delete"]') }
  // Drag to reorder is off in the select mode.
  await mouseDragThumb(page, thumb("p1"), thumb("p3"))
  const order44 = (await thumbIds(page)).join()
  expect(empty44.count === "0 selected" && empty44.copy && empty44.del && order44 === "p1,p2,p3,p4", `${name}: 44a Select shows the bar with Copy and Delete off, and a drag moves no page`, `${JSON.stringify(empty44)}, order ${order44}`)
  const label44 = await positionLabel(page)
  await mark("p1")
  await mark("p2")
  const marks44 = await marked()
  const label44b = await positionLabel(page)
  await shot(page, "p2-select-mode")
  expect(marks44.join() === "p1,p2" && (await countText()) === "2 selected" && label44 === label44b, `${name}: 44b a tap marks a page and does not go to it`, `marked ${marks44}, "${await countText()}", position ${label44} -> ${label44b}`)
  await mark("p2")
  await mark("p2")
  await page.click('[data-action="select-copy"]')
  await waitCount(6)
  const ids44 = await pageIds(page)
  await waitStrokesOf(ids44[2], base44[0])
  await waitStrokesOf(ids44[3], base44[1])
  const strokes44 = [await strokesOf(page, ids44[2]), await strokesOf(page, ids44[3])]
  await goToNumber(page, 1)
  await waitPageRendered(page, "p1")
  const source44 = (await inkOf(page, "p1")).pixels
  await goToNumber(page, 3)
  await waitPageRendered(page, ids44[2])
  const copy44 = (await inkOf(page, ids44[2])).pixels
  expect(ids44[0] === "p1" && ids44[1] === "p2" && ids44[4] === "p3" && ids44[5] === "p4" && !["p1", "p2", "p3", "p4"].includes(ids44[2]) && strokes44.join() === base44.join() && copy44 === source44 && source44 > 100, `${name}: 44c Copy puts the copies with their ink after the last marked page`, `order ${ids44}, copy strokes ${strokes44}, ink pixels source ${source44}, copy ${copy44}`)
  await page.click('[data-action="undo"]')
  await waitCount(4)
  const undone44 = (await pageIds(page)).join()
  expect(undone44 === "p1,p2,p3,p4" && (await strokesOf(page, "p1")) === base44[0], `${name}: 44d one Undo removes both copies`, `order ${undone44}`)
  await ensureSide(page)
  await mark("p2")
  await mark("p3")
  await page.click('[data-action="select-delete"]')
  await page.waitForSelector(".ask-dialog[open]")
  const ask44 = ((await page.textContent(".ask-dialog[open] .ask-text")) ?? "").trim()
  await answerAsk(page)
  await waitCount(2)
  const left44 = (await pageIds(page)).join()
  await page.click('[data-action="undo"]')
  await waitCount(4)
  const back44 = (await pageIds(page)).join()
  expect(ask44 === "Delete 2 pages?" && left44 === "p1,p4" && back44 === "p1,p2,p3,p4" && (await strokesOf(page, "p2")) === base44[1], `${name}: 44e Delete asks once and one Undo brings the pages back with their ink`, `"${ask44}", left ${left44}, after Undo ${back44}`)
  await ensureSide(page)
  for (const id of ["p1", "p2", "p3", "p4"]) await mark(id)
  await page.click('[data-action="select-delete"]')
  await page.waitForFunction(() => document.querySelector("#message")?.textContent?.includes("A PDF keeps at least one page."), null, { timeout: 3000 }).catch(() => undefined)
  const message44 = ((await page.textContent("#message")) ?? "").trim()
  const asked44 = await isShown(page, ".ask-dialog[open]")
  expect(message44 === "A PDF keeps at least one page." && !asked44 && (await count()) === 4, `${name}: 44f Delete with all pages marked says a PDF keeps one page and deletes nothing`, `message "${message44}", dialog ${asked44}, pages ${await count()}`)
  await page.click('[data-action="select-done"]')
  const doneBar = await isShown(page, ".select-bar")
  const doneButton = await isShown(page, modeButton)
  await page.click(`${thumb("p3")} .thumb-slot`)
  await page.waitForFunction(() => document.querySelector(".page-number")?.dataset.number === "3", null, { timeout: 3000 })
  expect(!doneBar && doneButton && (await positionLabel(page)) === "3 / 4", `${name}: 44g Done leaves the select mode and a tap goes to the page again`, `bar ${doneBar}, Select ${doneButton}, ${await positionLabel(page)}`)
  await ensureSide(page)
  await page.click(modeButton)
  await mark("p1")
  await page.click('[data-action="side-panel"]')
  await ensureSide(page)
  const reopened44 = { bar: await isShown(page, ".select-bar"), select: await isShown(page, modeButton), marked: (await marked()).length }
  expect(!reopened44.bar && reopened44.select && reopened44.marked === 0, `${name}: 44h closing the side panel leaves the select mode and clears the marks`, JSON.stringify(reopened44))

  // 45. The nested page menu.
  await thumbMenu(page, "p2")
  const top45 = await page.$$eval(".menu [data-item]", (nodes) => nodes.map((n) => n.dataset.item).join(","))
  await shot(page, "p2-page-menu")
  await page.click('.menu [data-item="add-page"]')
  const fold45 = await page.$$eval(".menu [data-item]", (nodes) => nodes.map((n) => n.dataset.item).sort().join(","))
  const choice45 = await page.$$eval(".menu .menu-choice-option", (nodes) => nodes.map((n) => `${n.dataset.value}:${n.getAttribute("aria-pressed")}`).join(","))
  await shot(page, "p2-add-page-fold")
  await page.click('.menu [data-item="back"]')
  const backTop45 = await page.$$eval(".menu [data-item]", (nodes) => nodes.map((n) => n.dataset.item).join(","))
  await page.keyboard.press("Escape")
  expect(top45 === "add-page,rotate,bookmark,delete" && backTop45 === top45, `${name}: 45a the page menu has 4 lines and the back line returns to them`, `top ${top45}, after back ${backTop45}`)
  expect(fold45 === "add-blank,add-copy,add-grid,add-lined,back,join" && choice45 === "after:true,before:false", `${name}: 45b the Add page fold has Blank, Lined, Grid, Copy of this page, From another PDF and the After | Before switch`, `items ${fold45}, switch ${choice45}`)
  await thumbMenu(page, "p2", "add-lined", "before")
  await waitCount(5)
  const before45 = await pageIds(page)
  const kind45 = await pageData(page, before45[1], "kind")
  expect(before45[0] === "p1" && before45[2] === "p2" && kind45 === "lined", `${name}: 45c Add page, Before and Lined adds a lined page before the page`, `order ${before45}, kind ${kind45}`)
  await thumbMenu(page, "p2", "add-copy")
  await waitCount(6)
  const after45 = await pageIds(page)
  await waitStrokesOf(after45[3], base44[1])
  expect(after45[2] === "p2" && after45[4] === "p3" && (await strokesOf(page, after45[3])) === base44[1], `${name}: 45d Copy of this page with After adds a copy with its ink after the page, and After is the default`, `order ${after45}`)
  await thumbMenu(page, "p1")
  await page.click('.menu [data-item="rotate"]')
  const rotate45 = await page.$$eval(".menu [data-item]", (nodes) => nodes.map((n) => n.dataset.item).sort().join(","))
  await shot(page, "p2-rotate-fold")
  await page.click('.menu [data-item="rotate-left"]')
  await page.waitForFunction(() => document.querySelector('.page[data-page-id="p1"]')?.dataset.rotation === "270", null, { timeout: 5000 })
  expect(rotate45 === "back,rotate-left,rotate-right", `${name}: 45e Rotate opens a fold with Left and Right, and Left turns the page`, `items ${rotate45}, rotation ${await pageData(page, "p1", "rotation")}`)
  await page.click('[data-action="undo"]')
  await page.click('[data-action="undo"]')
  await page.click('[data-action="undo"]')
  await waitCount(4)

  // 46. Lock hides Select, the colors and the tools. The page menu keeps only Bookmark.
  await page.click('[data-action="lock"]')
  await page.waitForTimeout(200)
  await ensureSide(page).catch(() => undefined)
  const locked46 = {
    select: await isShown(page, modeButton),
    color: await isShown(page, ".color-button"),
    pins: await isShown(page, ".pin"),
    pen: await isShown(page, '[data-tool="pen"]'),
  }
  await page.click(`${thumb("p2")} [data-action="page-menu"]`)
  await page.waitForSelector(".menu")
  const menu46 = await page.$$eval(".menu [data-item]", (nodes) => nodes.map((n) => n.dataset.item).join(","))
  await page.keyboard.press("Escape")
  expect(!locked46.select && !locked46.color && !locked46.pins && !locked46.pen && menu46 === "bookmark", `${name}: 46 Lock hides Select, the color controls and the tools, and the page menu keeps only Bookmark`, `${JSON.stringify(locked46)}, menu ${menu46}`)
  await page.click('[data-action="lock"]')
  await page.waitForTimeout(200)
  await backToList()
}
