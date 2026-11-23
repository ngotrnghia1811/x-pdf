import path from "node:path"
import { openToolPdf } from "./check-editor-textbox.mjs"
import { SCAN } from "./check-editor-sweep.mjs"
import { placeOf } from "./check-editor-zoom-kit.mjs"

// WHY a fast lift: the old input path flings with the pinch center speed (Q-A 25.5).
export async function fastPinch(page, end = "both", rest = 0) {
  return page.evaluate(async ({ end, rest }) => {
    const el = document.querySelector(".scroller")
    el.scrollTop = 1100
    await new Promise((resolve) => setTimeout(resolve, 350))
    const r = el.getBoundingClientRect()
    const cx = r.left + r.width / 2
    const cy = r.top + r.height * 0.65
    const fire = (type, id, x, y) => el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: id, pointerType: "touch", clientX: x, clientY: y, width: 50, height: 50, buttons: type === "pointerup" ? 0 : 1 }))
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
    const rendered = []
    const observer = new MutationObserver((changes) => {
      for (const change of changes) if ([...change.addedNodes].some((node) => node instanceof Element && node.matches(".page-pdf"))) rendered.push(change.target.dataset.page)
    })
    observer.observe(el, { childList: true, subtree: true })
    fire("pointerdown", 901, cx - 80, cy)
    fire("pointerdown", 902, cx + 80, cy)
    for (let i = 1; i <= 12; i++) {
      await wait(16)
      fire("pointermove", 901, cx - 80 - i * 7, cy - i * 8)
      fire("pointermove", 902, cx + 80 + i * 7, cy - i * 8)
    }
    await wait(rest)
    const resting = document.querySelector(".pdf-view").classList.contains("pinching")
    if (end === "pen") {
      el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, pointerId: 903, pointerType: "pen", clientX: cx, clientY: cy - 96, width: 0.5, height: 0.5, buttons: 1, button: 0 }))
      el.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 903, pointerType: "pen", clientX: cx, clientY: cy - 96, buttons: 0 }))
    }
    if (end !== "lost") {
      fire(end === "cancel" ? "pointercancel" : "pointerup", 901, cx - 164, cy - 96)
      if (end === "one") await wait(200)
      fire("pointerup", 902, cx + 164, cy - 96)
    }
    const lift = { top: el.scrollTop, left: el.scrollLeft }
    const under = [...document.querySelectorAll(".page")].find((page) => { const box = page.getBoundingClientRect(); return cy - 96 >= box.top && cy - 96 <= box.bottom })?.dataset.page
    await wait(end === "lost" ? 3200 : 1000)
    observer.disconnect()
    return { lift, after: { top: el.scrollTop, left: el.scrollLeft }, under, rendered, resting, ended: !document.querySelector(".pdf-view").classList.contains("pinching") }
  }, { end, rest })
}

export async function checkPolish5(name, parent, shot, kit) {
  const context = await parent.context().browser().newContext({ ignoreHTTPSErrors: true, hasTouch: true, serviceWorkers: "block", viewport: { width: 768, height: 1024 } })
  const logs = []
  await context.route("**/log", async (route) => {
    logs.push(...(route.request().postDataJSON()?.lines ?? []))
    await route.fulfill({ status: 204, body: "" })
  })
  await context.tracing.start({ screenshots: true, snapshots: true })
  const page = await context.newPage()
  await page.addInitScript(() => Object.defineProperty(navigator, "onLine", { configurable: true, get: () => true }))
  const errors = []
  page.on("pageerror", (error) => errors.push(error.message))
  try {
    // WHY the address without the hash: in a full run the parent page shows a PDF,
    // so its address is a deep link (#/file/<id>). That PDF is on the hub, so this
    // new context syncs it, downloads its bytes and opens it a moment later. The
    // late open hid the list row that the next step clicked (unit 4.8 flake).
    await page.goto(parent.url().split("#")[0])
    await page.waitForSelector("body[data-ready='1']")
    await page.waitForSelector(".list-bar", { state: "visible" })
    await openToolPdf(name, page, kit, `polish5-${name}`, ["Pinch and toolbar", "Page under the fingers", "Neighbor page", "Last page"], 4)
    await page.setViewportSize({ width: 768, height: 1024 })
    const movement = await fastPinch(page)
    kit.expect(Math.abs(movement.after.top - movement.lift.top) <= 1 && Math.abs(movement.after.left - movement.lift.left) <= 1, `${name}: P5-1 no fling after a fast pinch lift`, JSON.stringify(movement))
    kit.expect(movement.rendered[0] === movement.under, `${name}: P5-2 the page under the fingers renders first`, JSON.stringify(movement))
    await page.waitForTimeout(5200)
    const firstPinches = logs.filter((line) => line.kind === "pinch")
    kit.expect(firstPinches.length === 1 && /zoom .*scrollTop .*scrollLeft .*fling no, lift to sharp \d+ ms/.test(firstPinches[0].text), `${name}: P5-12 one pinch diagnostic reaches the hub log`, JSON.stringify(firstPinches))
    for (const end of ["one", "cancel", "pen", "lost"]) {
      await page.reload()
      await page.waitForSelector('.page[data-rendered="1"]')
      const facts = await fastPinch(page, end, end === "lost" ? 0 : 700)
      kit.expect(facts.resting && facts.ended, `${name}: P5-3 ${end} ends the resting pinch`, JSON.stringify(facts))
    }
    await page.reload()
    await page.waitForSelector('.page[data-rendered="1"]')
    const top = '.view-bar '
    await page.click(`${top}[data-tool="pen"]`)
    const slider = page.locator(`${top}.size-slider`)
    const start = Number(await slider.getAttribute("data-value"))
    await page.click(`${top}[data-action="size-plus"]`)
    const plus = Number(await slider.getAttribute("data-value"))
    await page.click(`${top}[data-action="size-minus"]`)
    const label = await page.locator(`${top}.size-value`).textContent()
    kit.expect(Math.abs(plus - start - 0.2) < 0.001 && Number(await slider.getAttribute("data-value")) === start && /^\d+\.\d$/.test(label), `${name}: P5-4 size buttons take one 0.2 step`, `${start} -> ${plus} -> ${label}`)
    const before = await page.evaluate(() => { const el = document.querySelector(".scroller"); return { zoom: document.querySelector(".pdf-view").dataset.zoom, top: el.scrollTop, left: el.scrollLeft } })
    await page.click(`${top}[data-action="fit"]`)
    const canReturn = await page.locator(`${top}[data-action="fit"]`).getAttribute("data-return")
    await page.evaluate(() => { document.querySelector(".scroller").scrollTop += 100 })
    // WHY the place and not the scroll top (Q-A 2:8.7 line 3): the return keeps the page that the user
    // looks at now, so after a scroll it must not go back to the old top. P6-26 checks it on 40 pages.
    const fitPlace = await placeOf(page)
    await page.click(`${top}[data-action="fit"]`)
    const after = await page.evaluate(() => { const el = document.querySelector(".scroller"); return { zoom: document.querySelector(".pdf-view").dataset.zoom, top: el.scrollTop, left: el.scrollLeft } })
    const afterPlace = await placeOf(page)
    kit.expect(canReturn === "true" && before.zoom === after.zoom && afterPlace.page === fitPlace.page && Math.abs(afterPlace.spot - fitPlace.spot) < 0.04 && Math.abs(before.left - after.left) < 1, `${name}: P5-5 Fit width returns to the old zoom at the page of now after scrolling`, JSON.stringify({ before, after, fitPlace, afterPlace }))

    const settings = async (section) => { await page.click(`${top}[data-action="settings"]`); await page.click(`.settings-tab[data-section="${section}"]`) }
    await settings("toolbar")
    await page.check('[data-setting="floating-toolbar"]')
    await page.check('[data-floating-button="fit"]')
    await page.keyboard.press("Escape")
    const floating = '.floating-toolbar '
    await page.waitForSelector('.floating-toolbar:visible')
    const bar = page.locator(".floating-toolbar")
    const bounds = async () => page.evaluate(() => { const r = document.querySelector(".floating-toolbar").getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height, inside: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight } })
    const drag = async (pointerType, dx, dy) => page.evaluate(({ pointerType, dx, dy }) => {
      const grip = document.querySelector('[data-action="floating-grip"]')
      const box = grip.getBoundingClientRect()
      for (const [type, x, y] of [["pointerdown", box.x + 20, box.y + 20], ["pointermove", box.x + 20 + dx, box.y + 20 + dy], ["pointerup", box.x + 20 + dx, box.y + 20 + dy]]) grip.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 950, pointerType, clientX: x, clientY: y, buttons: type === "pointerup" ? 0 : 1, button: 0, width: pointerType === "pen" ? 0.5 : 30, height: pointerType === "pen" ? 0.5 : 30 }))
    }, { pointerType, dx, dy })
    const old = await bounds()
    await drag("touch", 2000, 2000)
    const moved = await bounds()
    await drag("pen", -200, -200)
    const pen = await bounds()
    const strokesBefore = await page.locator('.page').evaluateAll((pages) => pages.reduce((n, p) => n + Number(p.dataset.strokes), 0))
    await page.locator(`${floating}[data-tool="highlighter"]`).dispatchEvent("pointerdown", { pointerType: "pen", pointerId: 960, width: 0.5, height: 0.5, buttons: 1 })
    await page.locator(`${floating}[data-tool="highlighter"]`).dispatchEvent("pointerup", { pointerType: "pen", pointerId: 960, buttons: 0 })
    const strokesAfter = await page.locator('.page').evaluateAll((pages) => pages.reduce((n, p) => n + Number(p.dataset.strokes), 0))
    // Q-A 2:8.3 replaces Q-A 25.7: the pen moves the bar like a finger. It still draws nothing.
    kit.expect(moved.inside && (moved.x !== old.x || moved.y !== old.y) && pen.inside && (pen.x !== moved.x || pen.y !== moved.y) && strokesAfter === strokesBefore, `${name}: P5-6 finger and pen move the bar, and the pen on the bar draws nothing`, JSON.stringify({ old, moved, pen, strokesBefore, strokesAfter }))
    await drag("mouse", -180, -180)
    await page.click(`${floating}[data-tool="highlighter"]`)
    kit.expect(await page.locator(`${top}[data-tool="highlighter"]`).getAttribute("aria-pressed") === "true", `${name}: P5-7 both bars show the same tool`)
    await page.click(`${floating}[data-action="floating-size"]`)
    const popup = await page.locator('.floating-size-popup').boundingBox()
    const popupBar = await bounds()
    const separate = (box, bar) => box.x + box.width <= bar.x || bar.x + bar.width <= box.x || box.y + box.height <= bar.y || bar.y + bar.height <= box.y
    kit.expect(popup.x >= 0 && popup.y >= 0 && popup.x + popup.width <= 768 && popup.y + popup.height <= 1024 && separate(popup, popupBar), `${name}: P5-8 size popup stays beside the bar in the window`, JSON.stringify(popup))
    await page.keyboard.press("Escape")
    await page.click(`${floating}[data-action="color"]`)
    const colorPopup = await page.locator('.color-picker').boundingBox()
    kit.expect(colorPopup.x >= 0 && colorPopup.y >= 0 && colorPopup.x + colorPopup.width <= 768 && colorPopup.y + colorPopup.height <= 1024 && separate(colorPopup, await bounds()), `${name}: P5-8b color popup stays beside the bar in the window`, JSON.stringify(colorPopup))
    await page.keyboard.press("Escape")
    await page.click(`${floating}[data-action="floating-rotate"]`)
    await page.click(`${floating}[data-action="floating-fold"]`)
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("x-pdf.floating-toolbar")))
    await page.reload()
    await page.waitForSelector('.floating-toolbar:visible')
    const restored = await page.evaluate(() => JSON.parse(localStorage.getItem("x-pdf.floating-toolbar")))
    kit.expect(saved.x === restored.x && saved.y === restored.y && await bar.getAttribute("data-vertical") === "true" && await bar.getAttribute("data-folded") === "true" && (await bounds()).inside, `${name}: P5-9 place, direction and fold survive reload`, JSON.stringify(restored))
    await page.click(`${floating}[data-action="floating-unfold"]`)
    await page.click(`${top}[data-action="lock"]`)
    if (await page.locator('.pdf-view').getAttribute('data-zoom') !== '1.000') await page.click(`${top}[data-action="fit"]`)
    kit.expect(await page.locator(`${floating}[data-tool="pen"]:visible`).count() === 0, `${name}: P5-10 Lock hides floating drawing controls`)
    await page.click(`${top}[data-action="lock"]`)
    for (const viewport of [{ width: 768, height: 1024 }, { width: 1180, height: 820 }]) {
      await page.setViewportSize(viewport)
      const suffix = viewport.width === 768 ? "" : "-1180"
      const snap = async (label) => shot(page, `polish5-${label}${suffix}`)
      if (await bar.getAttribute("data-vertical") === "true") await page.click(`${floating}[data-action="floating-rotate"]`)
      await snap("float-row")
      await page.click(`${floating}[data-action="floating-rotate"]`)
      await snap("float-column")
      await page.click(`${floating}[data-action="floating-fold"]`)
      await snap("float-folded")
      await page.click(`${floating}[data-action="floating-unfold"]`)
      await page.click(`${floating}[data-action="floating-size"]`)
      await snap("size-buttons")
      await page.keyboard.press("Escape")
      await snap("fit-back")
      await settings("display")
      await page.selectOption('[data-setting="theme"]', "high-contrast")
      await snap("high-contrast-settings")
      await page.keyboard.press("Escape")
      await snap("high-contrast")
      const scan = await page.evaluate(SCAN, { root: ".floating-toolbar", touch: true })
      kit.expect((await bounds()).inside && scan.pairs.length === 0, `${name}: P5-11 ${viewport.width} High contrast floating bar has no overlaps`, JSON.stringify(scan.pairs))
    }
    await settings("toolbar")
    await page.locator('[data-floating-settings] [data-toolbar-id="pen"]').scrollIntoViewIfNeeded()
    await page.evaluate(() => {
      const grip = document.querySelector('[data-floating-settings] [data-toolbar-grip="highlighter"]')
      const from = grip.getBoundingClientRect()
      const to = document.querySelector('[data-floating-settings] [data-toolbar-id="pen"]').getBoundingClientRect()
      grip.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, pointerType: "mouse", pointerId: 980, button: 0, clientX: from.x + 20, clientY: from.y + 20 }))
      for (const type of ["pointermove", "pointermove", "pointerup"]) window.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerType: "mouse", pointerId: 980, button: 0, clientX: to.x + to.width / 2, clientY: to.y + 5 }))
    })
    const reordered = await page.evaluate(() => JSON.parse(localStorage.getItem("x-pdf.floating-toolbar")).order[0])
    kit.expect(reordered === "highlighter", `${name}: P5-14 Floating has its own grip order`, reordered)
    await page.click('[data-action="toolbar-reset"]')
    const reset = await page.evaluate(() => JSON.parse(localStorage.getItem("x-pdf.floating-toolbar")))
    kit.expect(!reset.enabled && !reset.folded && !reset.vertical && reset.buttons.length === 8 && reset.order[0] === "pen", `${name}: P5-15 Reset restores the Floating defaults`, JSON.stringify(reset))
    await page.keyboard.press("Escape")
    kit.expect(errors.length === 0, `${name}: P5-13 no page errors`, errors.join(" | "))
  } finally {
    await context.tracing.stop({ path: path.join(kit.logDir, `editor-${name}-polish5-trace.zip`) })
    await context.close()
  }
}
