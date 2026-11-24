import path from "node:path"
import { makePicture, waitPictures, picturePixels, dragHandle } from "./check-editor-picture.mjs"
import { openToolPdf, pathPage, tapPage, exportedFacts } from "./check-editor-textbox.mjs"
import { SCAN } from "./check-editor-sweep.mjs"

// WHY synthetic pen events: a mouse resize alone does not check stylus routing.
export async function penDrag(page, selector, dx, dy, pointerType = "pen") {
  return page.evaluate(async ({ selector, dx, dy, pointerType }) => {
    const element = document.querySelector(selector)
    const box = element.getBoundingClientRect()
    const x = box.left + box.width / 2
    const y = box.top + box.height / 2
    const fire = (type, fraction) => element.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerType, pointerId: 791, isPrimary: true, button: 0, buttons: type === "pointerup" ? 0 : 1, width: 1, height: 1, clientX: x + dx * fraction, clientY: y + dy * fraction }))
    fire("pointerdown", 0)
    for (let i = 1; i <= 12; i++) {
      fire("pointermove", i / 12)
      await new Promise((resolve) => requestAnimationFrame(resolve))
    }
    fire("pointerup", 1)
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  }, { selector, dx, dy, pointerType })
}

export async function checkPolish4(name, page, shot, kit) {
  const { expect, isShown, dragPage, goToNumber, logDir } = kit
  const [p1, , p3] = await openToolPdf(name, page, kit, "polish4", ["Haystack context around a match", "A line for the list"], 3)
  await page.click('[data-tool="pen"]')
  await dragPage(page, p1, { pointerType: "pen", pointerId: 720, from: [0.2, 0.5], to: [0.8, 0.5], steps: 12 })
  await page.click('[data-tool="lasso"]')
  await pathPage(page, p1, [[0.1, 0.43], [0.9, 0.43], [0.9, 0.58], [0.1, 0.58], [0.1, 0.44]], 721)
  await page.waitForSelector('.lasso-box[data-count="1"]:visible')
  const knobs = await page.evaluate(() => ({
    icon: !!document.querySelector('.lasso-move svg'),
    plus: document.querySelector('.lasso-move')?.textContent?.includes("+"),
    targets: [...document.querySelectorAll('.lasso-handle')].map((el) => {
      const r = el.getBoundingClientRect()
      const s = getComputedStyle(el, "::before")
      return { w: r.width, h: r.height, dot: parseFloat(s.width), round: s.borderRadius }
    }),
  }))
  const scan = await page.evaluate(SCAN, { root: ".lasso-layer", touch: true })
  expect(knobs.icon && !knobs.plus && knobs.targets.length === 4 && knobs.targets.every((r) => r.w === 44 && r.h === 44 && r.dot === 14) && scan.pairs.length === 0, `${name}: P4-1 move arrows and round 14 px corners have clear 44 px targets`, JSON.stringify({ knobs, scan }))
  await shot(page, "polish4-knobs")
  const width = () => page.locator('.lasso-box').boundingBox().then((r) => r.width)
  const beforePen = await width()
  await penDrag(page, '.lasso-handle[data-corner="se"]', -70, 0)
  const afterPen = await width()
  expect(afterPen < beforePen - 40, `${name}: P4-2a a stylus corner drag resizes a thin line`, `${beforePen} -> ${afterPen} px`)
  await dragHandle(page, '.lasso-handle[data-corner="se"]', -40, 0)
  const afterMouse = await width()
  expect(afterMouse < afterPen - 20, `${name}: P4-2b a mouse corner drag resizes the thin line`, `${afterPen} -> ${afterMouse} px`)
  await page.click('[data-action="lasso-delete"]')
  await page.click('[data-action="picture"]')
  await page.setInputFiles('input[data-action="picture-file"]', await makePicture(page))
  await waitPictures(page, 1)
  const placed = await picturePixels(page)
  await page.click('[data-tool="lasso"]')
  await tapPage(page, p1, [placed.x + placed.w / 2, placed.y + placed.h / 2], 723)
  await page.waitForSelector('.lasso-box[data-count="1"]:visible')
  const picBefore = await width()
  await penDrag(page, '.lasso-handle[data-corner="se"]', 60, 30)
  const picAfter = await width()
  expect(picAfter > picBefore + 30, `${name}: P4-2c a stylus corner drag resizes a picture`, `${picBefore} -> ${picAfter} px`)
  await page.click('[data-tool="pen"]')
  const slider = await page.locator('.size-slider').boundingBox()
  expect(slider.width >= 240, `${name}: P4-3 the size slider is at least 240 px long`, `${slider.width} px`)
  await page.mouse.move(slider.x + slider.width * 0.8, slider.y + slider.height / 2)
  await page.mouse.down()
  await page.mouse.move(slider.x - 30, slider.y + slider.height / 2, { steps: 12 })
  await page.mouse.up()
  const draggedSize = await page.getAttribute('.size-slider', 'aria-valuenow')
  expect(draggedSize === "0.4", `${name}: P4-3b a mouse drag keeps pointer capture beyond the slider edge`, `size ${draggedSize}`)
  await shot(page, "polish4-slider")

  await page.setViewportSize({ width: 1180, height: 820 })
  for (const [side, panel, action] of [["left", ".side-panel", "side-panel"], ["right", ".tool-panel", "tool-panel"]]) {
    if (!(await isShown(page, panel))) await page.click(`[data-action="${action}"]`)
    await page.waitForTimeout(250)
    const edge = `.panel-edge[data-side="${side}"]`
    const initial = (await page.locator(panel).boundingBox()).width
    await page.evaluate(() => {
      window.p4Layouts = 0
      window.p4Watcher = new MutationObserver((records) => { if (records.some((r) => r.target.classList?.contains("page"))) window.p4Layouts++ })
      window.p4Watcher.observe(document.querySelector('.content'), { subtree: true, attributes: true, attributeFilter: ["style"] })
    })
    // WHY split down/move/up: the check must see 0 page layouts during the drag.
    const drag = await page.evaluate(async ({ edge, delta }) => {
      const el = document.querySelector(edge)
      const r = el.getBoundingClientRect()
      const x = r.left + r.width / 2
      const y = r.top + r.height / 2
      const fire = (type, dx) => el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 780, pointerType: "pen", isPrimary: true, button: 0, buttons: type === "pointerup" ? 0 : 1, clientX: x + dx, clientY: y }))
      fire("pointerdown", 0)
      for (let i = 1; i <= 12; i++) { fire("pointermove", delta * i / 12); await new Promise((r) => requestAnimationFrame(r)) }
      const during = window.p4Layouts
      fire("pointerup", delta)
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
      const end = window.p4Layouts
      window.p4Watcher.disconnect()
      return { during, end }
    }, { edge, delta: side === "left" ? 100 : -100 })
    const grown = (await page.locator(panel).boundingBox()).width
    expect(Math.abs(grown - initial - 100) < 2 && drag.during === 0 && drag.end === 1, `${name}: P4-4a ${side} panel grows with 0 page layouts during the drag and 1 at the end`, JSON.stringify({ initial, grown, drag }))
    await penDrag(page, edge, side === "left" ? 1600 : -1600, 0, "touch")
    const max = (await page.locator(panel).boundingBox()).width
    await penDrag(page, edge, side === "left" ? -1600 : 1600, 0)
    const min = (await page.locator(panel).boundingBox()).width
    await penDrag(page, edge, side === "left" ? 130 : -130, 0)
    const saved = (await page.locator(panel).boundingBox()).width
    await page.waitForSelector('.sync-status[data-state="synced"]', { state: "attached", timeout: 5000 }).catch(async (error) => {
      throw new Error(`${error.message.split("\n")[0]} Status: ${await page.locator('.sync-status').evaluateAll((nodes) => nodes.map((el) => el.outerHTML))}`)
    })
    await page.reload()
    await page.waitForSelector('.page[data-rendered="1"]')
    const kept = (await page.locator(panel).boundingBox()).width
    await page.locator(edge).dblclick()
    const reset = (await page.locator(panel).boundingBox()).width
    expect(max === 590 && min === 200 && Math.abs(saved - kept) < 1 && Math.abs(reset - initial) < 1, `${name}: P4-4b ${side} panel clamps, keeps its width after reload and resets on double-click`, JSON.stringify({ max, min, saved, kept, reset, initial }))
    await penDrag(page, edge, side === "left" ? 110 : -110, 0)
    if (side === "left") await shot(page, "polish4-panel-resized")
    await page.click(`[data-action="${action}"]`)
  }
  await page.setViewportSize({ width: 768, height: 1024 })
  await page.click('[data-action="side-panel"]')
  await page.waitForTimeout(200)
  const narrowBefore = (await page.locator('.side-panel').boundingBox()).width
  await penDrag(page, '.panel-edge[data-side="left"]', -50, 0, "touch")
  const narrowAfter = (await page.locator('.side-panel').boundingBox()).width
  expect(narrowAfter < narrowBefore - 30, `${name}: P4-4c the overlaid panel also resizes on a narrow screen`, `${narrowBefore} -> ${narrowAfter}`)
  await page.click('[data-action="side-panel"]')
  await page.setViewportSize({ width: 820, height: 1180 })

  await goToNumber(page, 1)
  await page.click('[data-tool="text"]')
  await tapPage(page, p1, [0.15, 0.65], 725)
  await page.keyboard.type("A long prefix fills this search row before Zebra crossing ahead")
  await tapPage(page, p1, [0.75, 0.88], 726)
  await goToNumber(page, 3)
  await page.click('[data-tool="comment"]')
  await tapPage(page, p3, [0.5, 0.4], 727)
  await page.keyboard.type("A zebra in a comment")
  await tapPage(page, p3, [0.8, 0.8], 728)
  await page.click('[data-tool="pen"]')
  await page.click('[data-action="tool-panel"]')
  await page.click('.search-mode[data-mode="pdf"]')
  await page.fill('.search-field', "haystack")
  await page.waitForSelector('.search-results[data-total="3"]')
  const rows = await page.locator('.search-result').allTextContents()
  await page.click('.search-result[data-index="2"]')
  await page.waitForFunction(() => document.querySelector('.page-number')?.dataset.number === "3")
  const selected = await page.getAttribute('.search-result[aria-current="true"]', 'data-index')
  await page.click('[data-action="search-previous"]')
  const previous = await page.getAttribute('.search-result[aria-current="true"]', 'data-index')
  expect(rows.length === 3 && rows.every((text, i) => text.includes(`Page ${i + 1}`) && text.toLowerCase().includes("haystack")) && selected === "2" && previous === "1", `${name}: P4-5a PDF rows show page and context, a tap goes there and arrows mark the current row`, JSON.stringify({ rows, selected, previous }))
  await page.click('.search-mode[data-mode="notes"]')
  await page.fill('.search-field', "zebra")
  await page.waitForSelector('.search-results[data-total="2"]')
  const notes = await page.locator('.search-result').allTextContents()
  await penDrag(page, '.panel-edge[data-side="right"]', 1600, 0)
  const marksVisible = await page.locator('.search-result-text').evaluateAll((lines) => lines.every((line) => {
    const box = line.getBoundingClientRect()
    const mark = line.querySelector('mark').getBoundingClientRect()
    return mark.left >= box.left && mark.right <= box.right
  }))
  expect(marksVisible, `${name}: P4-5d search marks stay visible after long context in a 200 px panel`)
  await page.click('.search-result[data-index="1"]')
  await page.waitForSelector('.comment-card:visible')
  expect(notes[0].includes("Page 1") && notes[1].includes("Page 3") && await page.getAttribute('.search-result[aria-current="true"]', 'data-index') === "1", `${name}: P4-5b My notes lists text boxes and comments and selects the comment`, notes.join(" | "))
  await shot(page, "polish4-search-list")
  await page.locator('.panel-edge[data-side="right"]').dblclick()
  await page.click('.search-mode[data-mode="pdf"]')
  await page.fill('.search-field', "")
  await page.click('[data-action="tool-panel"]')

  const settings = async () => { await page.click('[data-action="settings"]:visible'); await page.click('.settings-tab[data-section="toolbar"]') }
  await settings()
  const moveSetting = async (id, target, pointerType) => {
    target = `.toolbar-order ${target}`
    const grip = page.locator(`.toolbar-order [data-toolbar-grip="${id}"]`)
    await grip.scrollIntoViewIfNeeded()
    const r = await grip.boundingBox()
    await page.evaluate(({ id, x, y, pointerType }) => {
      document.querySelector(`.toolbar-order [data-toolbar-grip="${id}"]`).dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, pointerId: 790, pointerType, button: 0, clientX: x, clientY: y }))
    }, { id, x: r.x + 22, y: r.y + 22, pointerType })
    if (pointerType === "touch") await page.waitForTimeout(550)
    await page.locator(target).scrollIntoViewIfNeeded()
    const to = await page.locator(target).boundingBox()
    await page.evaluate(({ x, y, pointerType }) => {
      for (const type of ["pointermove", "pointermove", "pointerup"]) window.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 790, pointerType, button: 0, clientX: x, clientY: y, buttons: type === "pointerup" ? 0 : 1 }))
    }, { x: to.x + to.width / 2, y: to.y + 10, pointerType })
  }
  await moveSetting("files", '.toolbar-part-settings[data-toolbar-part="middle"] .toolbar-part-title', "mouse")
  const mousePart = await page.locator('.toolbar-order [data-toolbar-id="files"]').evaluate((el) => el.closest('[data-toolbar-part]').dataset.toolbarPart)
  await moveSetting("files", '.toolbar-part-settings[data-toolbar-part="left"] .toolbar-part-title', "touch")
  const touchPart = await page.locator('.toolbar-order [data-toolbar-id="files"]').evaluate((el) => el.closest('[data-toolbar-part]').dataset.toolbarPart)
  await moveSetting("pen", '.toolbar-part-settings[data-toolbar-part="left"] .toolbar-part-title', "touch")
  await shot(page, "polish4-settings-toolbar")
  await page.click('[data-action="close-settings"]')
  const barPart = await page.locator('.view-bar [data-tool="pen"]').evaluate((el) => el.closest('[data-toolbar-part]').dataset.toolbarPart)
  await page.waitForSelector('.sync-status[data-state="synced"]', { state: "attached" })
  await page.reload()
  await page.waitForSelector('.page[data-rendered="1"]')
  const keptPart = await page.locator('.view-bar [data-tool="pen"]').evaluate((el) => el.closest('[data-toolbar-part]').dataset.toolbarPart)
  await settings()
  await page.click('[data-action="toolbar-reset"]')
  const defaults = await page.evaluate(() => JSON.parse(localStorage.getItem("x-pdf.toolbar-order")))
  await page.click('[data-action="close-settings"]')
  expect(mousePart === "middle" && touchPart === "left" && barPart === "left" && keptPart === "left" && defaults.middle[0] === "pen" && defaults.right[3] === "export", `${name}: P4-6 mouse and long-press touch move buttons between parts, reload keeps the order and Reset restores defaults`, JSON.stringify({ mousePart, touchPart, barPart, keptPart, defaults }))

  await page.click('[data-action="lock"]')
  // WHY a stub: a desktop WebKit check must not open the Mac share sheet.
  await page.evaluate(() => Object.defineProperty(navigator, "canShare", { value: () => false, configurable: true }))
  const file = path.join(logDir, `editor-${name}-polish4-export.pdf`)
  const exported = await exportedFacts(page, file, () => page.click('[data-action="toolbar-export"]'))
  expect(exported.bytes.length > 100 && exported.text.includes("Haystack"), `${name}: P4-7 the toolbar Export button delivers a PDF while Lock is on`, `${exported.bytes.length} bytes in ${file}`)
  await page.click('[data-action="lock"]')
  if (await isShown(page, '.tool-panel')) await page.click('[data-action="tool-panel"]')
  for (const size of [{ width: 768, height: 1024 }, { width: 1180, height: 820 }]) {
    await page.setViewportSize(size)
    // WHY two frames: the build badge fits its row one frame after a resize (unit 4.12 part B). A scan before it sees the row of the old size.
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    const scan = await page.evaluate(SCAN, { root: ".view-bar", touch: true })
    const rowCount = await page.evaluate(() => new Set([...document.querySelectorAll('.view-bar button')].filter((b) => b.getClientRects().length).map((b) => Math.round(b.getBoundingClientRect().top))).size)
    const right = await page.locator('.bar-right').boundingBox()
    // WHY the badge: it is the last item of the bar (unit 4.12 part B, Q-A 2:14.3). On a row that it shares with the Right part, the Right part ends where the badge starts. On a row of its own the Right part ends at the window edge.
    const badge = await page.evaluate(() => {
      const el = document.querySelector(".view-bar .build-badge")
      return el && !el.hidden ? { left: el.getBoundingClientRect().left, own: el.dataset.row === "own" } : null
    })
    const end = badge && !badge.own ? badge.left : size.width
    expect(scan.pairs.length === 0 && rowCount <= 2 && Math.abs(right.x + right.width - end) < 16, `${name}: P4-8 default toolbar has no overlap in at most 2 rows at ${size.width} px, with the Right part at the end`, JSON.stringify({ scan, rowCount, right }))
    if (size.width === 768) await shot(page, "polish4-toolbar-768")
  }
  // A long PDF result list mounts only the rows near the scroll position.
  await openToolPdf(name, page, kit, "polish4-many", Array.from({ length: 15 }, () => "haystack ".repeat(4)), 5)
  await page.click('[data-action="tool-panel"]')
  await page.fill('.search-field', "haystack")
  await page.waitForSelector('.search-results[data-total="300"]')
  const mounted = await page.locator('.search-result').count()
  await page.locator('.search-results').evaluate((el) => { el.scrollTop = 200 * 72 })
  await page.waitForFunction(() => Number(document.querySelector('.search-result')?.dataset.index) > 100)
  expect(mounted < 20 && await page.locator('.search-result').count() < 20, `${name}: P4-5c 300 matches render fewer than 20 rows, including after a scroll`, `${mounted} mounted rows at the start`)
  await page.fill('.search-field', "")
  await page.click('[data-action="tool-panel"]')
  await page.click('[data-action="back"]')
}
