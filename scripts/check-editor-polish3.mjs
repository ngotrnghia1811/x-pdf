// The browser steps of unit 4.2 (polish 3): undo at once on a two-finger double
// tap, hold to grow after 0.6 s, no color dot under the size slider, the search
// switch "PDF text | My notes", the lasso on any part, the move handle with the
// 44 px box, the pinch as one picture and the visual sweep. check-editor.mjs
// runs them last, once for each browser, and passes its helpers in `kit`.
// `X_PDF_CHECK_ONLY=polish3 pnpm check:editor` runs them alone.
//
// WHY a separate file: check-editor.mjs is long. These steps need only the
// helpers that it passes in `kit`. The visual sweep has its own file.
//
// All input is synthetic Pointer Events: "touch" for the fingers, "pen" for the
// stylus and "mouse" for the Macs.

import { checkSweep } from "./check-editor-sweep.mjs"
import { makePicture, picturePixels, waitPictures } from "./check-editor-picture.mjs"
import { openToolPdf, pageItems, pathPage, tapPage } from "./check-editor-textbox.mjs"

export async function checkPolish3(name, page, shot, kit) {
  const { expect, dragPage, inkOf, strokesOf, goToNumber, isShown } = kit

  const waitStrokes = (id, count, timeout = 4000) =>
    page
      .waitForFunction(([id, count]) => document.querySelector(`.page[data-page-id="${id}"]`)?.dataset.strokes === String(count), [id, count], { timeout })
      .then(() => true)
      .catch(() => false)
  const rectOf = (id) =>
    page.evaluate((id) => {
      const r = document.querySelector(`.page[data-page-id="${id}"]`).getBoundingClientRect()
      return { left: r.left, top: r.top, width: r.width, height: r.height }
    }, id)
  const backToList = async () => {
    if (await isShown(page, ".list-bar")) return
    await page.click('[data-action="back"]')
    await page.waitForSelector(".list-bar", { state: "visible" })
  }

  // ---- P3-1 Undo at once on a two-finger double tap (Q-A 19.2 line 1) ------------
  // `count` two-finger taps made of touch Pointer Events. The tap number 2 is
  // timed: the result is the time from its pointerup to the change of the stroke
  // count, in milliseconds.
  const fingerTaps = (count, id, timed = true) =>
    page.evaluate(
      async ({ count, id, timed }) => {
        const scroller = document.querySelector(".scroller")
        const rect = scroller.getBoundingClientRect()
        const el = document.querySelector(`.page[data-page-id="${id}"]`)
        const fire = (type, pointerId, x) => scroller.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId, pointerType: "touch", isPrimary: pointerId === 11, clientX: x, clientY: rect.top + 300, width: 50, height: 50, buttons: type === "pointerup" ? 0 : 1 }))
        let ms = null
        for (let i = 0; i < count; i++) {
          fire("pointerdown", 11, rect.left + 200)
          fire("pointerdown", 12, rect.left + 300)
          await new Promise((r) => setTimeout(r, 60))
          const before = el.dataset.strokes
          const start = performance.now()
          fire("pointerup", 11, rect.left + 200)
          fire("pointerup", 12, rect.left + 300)
          if (i === 1 && timed) {
            while (el.dataset.strokes === before && performance.now() - start < 1500) await new Promise((r) => setTimeout(r, 0))
            ms = performance.now() - start
          }
          if (i < count - 1) await new Promise((r) => setTimeout(r, 150))
        }
        return ms
      },
      { count, id, timed },
    )
  const [tapId] = await openToolPdf(name, page, kit, "polish3-taps", ["Polish three, taps and hold", "Second line of the page"])
  await page.click('[data-tool="pen"]')
  for (let i = 0; i < 3; i++) await dragPage(page, tapId, { pointerType: "pen", pointerId: 30 + i, from: [0.2, 0.4 + 0.06 * i], to: [0.7, 0.4 + 0.06 * i], steps: 12 })
  await waitStrokes(tapId, 3)
  // The Undo button takes the third stroke. The redo stack then holds that stroke.
  await page.click('[data-action="undo"]')
  const two = await waitStrokes(tapId, 2)
  // A triple tap: undo (the second stroke goes), redo (it comes back), redo (the third stroke comes back).
  await fingerTaps(3, tapId)
  const tripled = await waitStrokes(tapId, 3, 3000)
  expect(two && tripled, `${name}: P3-1a a triple tap ends with the stroke back and the earlier undone stroke redone`, `strokes after the Undo button ${two ? 2 : "?"}, after the triple tap ${await strokesOf(page, tapId)}`)
  await page.waitForTimeout(700)
  const ms = await fingerTaps(2, tapId)
  const undone = await waitStrokes(tapId, 2, 1500)
  expect(undone && ms !== null && ms < 100, `${name}: P3-1b the second tap of a two-finger double tap undoes within 100 ms`, `${ms === null ? "no time" : ms.toFixed(1)} ms, strokes ${await strokesOf(page, tapId)} (the old wait was 450 ms)`)
  await page.waitForTimeout(700)
  // An undo that did nothing: a double tap on a page with no stroke left to undo, then a triple tap.
  await page.click('[data-action="undo"]')
  await page.click('[data-action="undo"]')
  await waitStrokes(tapId, 0)
  // WHY not timed: nothing changes, so a timed tap would wait for a change that never comes.
  await fingerTaps(2, tapId, false)
  await page.waitForTimeout(300)
  const none = await strokesOf(page, tapId)
  await page.waitForTimeout(700)
  await fingerTaps(3, tapId, false)
  await page.waitForTimeout(400)
  const redoOnce = await strokesOf(page, tapId)
  expect(none === 0 && redoOnce === 1, `${name}: P3-1c a double tap with nothing to undo changes nothing, and a triple tap then redoes one stroke`, `after the double tap ${none}, after the triple tap ${redoOnce}`)

  // ---- P3-2 Hold to grow starts after 0.6 s (Q-A 19.2 line 2) ----------------------
  // One highlighter stroke that rests `holdMs` at its start with a small shake, then moves right.
  const holdStroke = (y, holdMs, pointerId) =>
    page.evaluate(
      async ({ y, holdMs, pointerId }) => {
        const scroller = document.querySelector(".scroller")
        const rect = document.querySelector('.page[data-page="1"]').getBoundingClientRect()
        const at = (fx) => [rect.left + rect.width * fx, rect.top + rect.height * y]
        const fire = (type, [x, py]) => scroller.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId, pointerType: "pen", isPrimary: true, clientX: x, clientY: py, width: 1, height: 1, button: 0, buttons: type === "pointerup" ? 0 : 1, pressure: type === "pointerup" ? 0 : 0.5 }))
        fire("pointerdown", at(0.2))
        const start = performance.now()
        while (performance.now() - start < holdMs) {
          await new Promise((r) => setTimeout(r, 50))
          const [x, py] = at(0.2)
          fire("pointermove", [x + (Math.round(performance.now()) % 2), py])
        }
        for (let i = 1; i <= 12; i++) {
          await new Promise((r) => setTimeout(r, 8))
          fire("pointermove", at(0.2 + (0.35 * i) / 12))
        }
        fire("pointerup", at(0.55))
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
      },
      { y, holdMs, pointerId },
    )
  // The thickness of the highlight at a page fraction, in canvas pixels.
  const thickness = (fx, fy) =>
    page.evaluate(
      ([fx, fy]) => {
        const canvas = document.querySelector('.page[data-page="1"] canvas.page-hl')
        if (!canvas || canvas.width === 0) return 0
        const data = window.readPixels(canvas)
        const x = Math.round(fx * canvas.width)
        const mid = Math.round(fy * canvas.height)
        let count = 0
        for (let row = Math.max(0, mid - 120); row < Math.min(canvas.height, mid + 120); row++) if (data[(row * canvas.width + x) * 4 + 3] > 0) count += 1
        return count
      },
      [fx, fy],
    )
  await page.click('[data-tool="highlighter"]')
  await holdStroke(0.55, 0, 41)
  await holdStroke(0.68, 350, 42)
  await holdStroke(0.81, 1000, 43)
  await page.waitForTimeout(300)
  const plain = await thickness(0.45, 0.55)
  const early = await thickness(0.45, 0.68)
  const late = await thickness(0.45, 0.81)
  expect(plain > 0 && Math.abs(early - plain) <= 3, `${name}: P3-2a a hold of 0.35 s does not grow the highlight yet`, `no hold ${plain} px, hold 0.35 s ${early} px`)
  expect(late > plain * 1.25, `${name}: P3-2b a hold of 1 s has grown the highlight (it starts after 0.6 s, the old start was 1.5 s)`, `no hold ${plain} px, hold 1 s ${late} px`)

  // ---- P3-3 No color dot under the size slider (Q-A 19.2 line 3) ---------------------
  await page.click('[data-tool="pen"]')
  const slider = await page.evaluate(() => ({
    dots: document.querySelectorAll('.size-dot, [class*="size-dot"]').length,
    // The slider keeps its track and knob, and the number beside it.
    track: !!document.querySelector('[data-action="size"] .size-track .size-knob'),
    number: document.querySelector(".size-control .size-value")?.textContent?.trim() ?? "",
    // Nothing but the number sits in the preview box.
    previewChildren: document.querySelector(".size-control .size-preview")?.children.length ?? -1,
  }))
  expect(slider.dots === 0 && slider.track && slider.number !== "" && slider.previewChildren === 1, `${name}: P3-3 the size slider has no color dot, and it keeps the track, the knob and the number`, JSON.stringify(slider))
  await shot(page, "polish3-size-slider")
  await backToList()

  // ---- P3-4 The search switch "PDF text | My notes" (Q-A 19.2 line 4) ----------------
  const [s1, , s3] = await openToolPdf(name, page, kit, "polish3-search", ["Polish three, search", "The haystack line"], 3)
  await page.click('[data-tool="text"]')
  await tapPage(page, s1, [0.2, 0.55], 51)
  await page.keyboard.type("Zebra crossing ahead")
  await tapPage(page, s1, [0.5, 0.92], 52)
  await page.waitForTimeout(200)
  await goToNumber(page, 3)
  await page.click('[data-tool="comment"]')
  await tapPage(page, s3, [0.6, 0.5], 53)
  await page.waitForSelector(".comment-card", { state: "visible" })
  await page.keyboard.type("A zebra in a comment")
  await tapPage(page, s3, [0.8, 0.85], 54)
  await page.click('[data-tool="pen"]')
  await page.waitForTimeout(300)
  const itemsOk = (await pageItems(page, s1)).includes("text") && (await pageItems(page, s3)).includes("note")
  await goToNumber(page, 1)
  if (!(await isShown(page, ".tool-panel"))) await page.click('[data-action="tool-panel"]')
  await page.waitForSelector(".tool-panel", { state: "visible" })
  const waitCount = (text) => page.waitForFunction((text) => document.querySelector(".search-count")?.textContent?.trim() === text, text, { timeout: 8000 }).then(() => true).catch(() => false)
  const waitTotal = (total) => page.waitForFunction((total) => document.querySelector(".search-count")?.dataset.total === String(total), total, { timeout: 8000 }).then(() => true).catch(() => false)
  const pressedMode = () => page.evaluate(() => [...document.querySelectorAll(".search-mode")].find((b) => b.getAttribute("aria-pressed") === "true")?.dataset.mode ?? "")
  const startMode = await pressedMode()
  await page.click('.search-mode[data-mode="notes"]')
  await page.fill(".search-field", "ZEBRA")
  const notesFound = await waitCount("1 of 2")
  const marksOnText = await page.evaluate(() => document.querySelectorAll('.page[data-page="1"] .mark').length)
  await shot(page, "polish3-search-notes")
  await page.click('[data-action="search-next"]')
  const notesSecond = await waitCount("2 of 2")
  await page.waitForTimeout(500)
  const onPage3 = await page.evaluate(() => ({ number: document.querySelector(".page-number")?.dataset.number, icon: document.querySelectorAll(".note-icon.hit.current").length, card: !!document.querySelector(".comment-card") && document.querySelector(".comment-card").getClientRects().length > 0 }))
  expect(itemsOk && startMode === "pdf" && notesFound && notesSecond && marksOnText >= 1, `${name}: P3-4a My notes finds a text box word and a comment word on two pages (the word in capitals, so case does not count)`, `items ok ${itemsOk}, mode at start "${startMode}", count ${await page.textContent(".search-count")}, marks on the text box ${marksOnText}`)
  expect(onPage3.number === "3" && onPage3.icon === 1 && onPage3.card, `${name}: P3-4b the second match is the comment: the view goes to page 3, its icon is marked and its card opens`, JSON.stringify(onPage3))
  await shot(page, "polish3-search-comment")
  const stored = await page.evaluate(() => localStorage.getItem("x-pdf.search-mode"))
  await page.click('.search-mode[data-mode="pdf"]')
  await page.fill(".search-field", "haystack")
  const pdfFound = await waitCount("1 of 3")
  await page.fill(".search-field", "zebra")
  const pdfNone = await waitTotal(0)
  // WHY the quotes: prefs.ts keeps the value as JSON.
  expect(stored === '"notes"' && pdfFound && pdfNone, `${name}: P3-4c PDF text still finds the PDF word and not the notes, and the switch is kept on this device`, `stored "${stored}", "haystack" ${pdfFound}, "zebra" in PDF text has no match ${pdfNone}`)
  await page.click('.search-mode[data-mode="notes"]')
  await page.fill(".search-field", "zebra")
  await waitCount("1 of 2")
  // A change of a note changes the count: Delete the comment from its card.
  await page.click('[data-action="search-next"]')
  await waitCount("2 of 2")
  await page.waitForSelector(".comment-card", { state: "visible" })
  await page.click('[data-action="comment-delete"]')
  const countDrops = await waitCount("1 of 1")
  expect(countDrops, `${name}: P3-4d Delete of the comment changes the count at once`, `count ${await page.textContent(".search-count")}`)
  await page.click('.search-mode[data-mode="pdf"]')
  await page.fill(".search-field", "")
  await page.click('[data-action="tool-panel"]')
  await backToList()

  // ---- P3-5 and P3-6 Lasso on any part, the move handle, the 44 px box ------------------
  const [lassoId] = await openToolPdf(name, page, kit, "polish3-lasso", ["Polish three, lasso", "Second line of the page"])
  await page.click('[data-tool="pen"]')
  await dragPage(page, lassoId, { pointerType: "pen", pointerId: 61, from: [0.1, 0.5], to: [0.9, 0.5], steps: 24 })
  await waitStrokes(lassoId, 1)
  await page.click('[data-tool="lasso"]')
  await page.waitForTimeout(200)
  // The loop holds only the left end of the line. The old rule needed half of it.
  await pathPage(page, lassoId, [[0.04, 0.42], [0.22, 0.42], [0.22, 0.58], [0.04, 0.58], [0.04, 0.44]], 62)
  const boxed = await page
    .waitForFunction(() => { const el = document.querySelector(".lasso-box"); return !!el && el.getClientRects().length > 0 && el.dataset.count === "1" }, null, { timeout: 4000 })
    .then(() => true)
    .catch(() => false)
  expect(boxed, `${name}: P3-5a a loop around one end of a long line selects the line`, `box count ${await page.evaluate(() => document.querySelector(".lasso-box")?.dataset.count ?? "none")}`)
  const lineBox = await page.locator(".lasso-box").boundingBox()
  const handleBox = await page.locator(".lasso-move").boundingBox()
  const menuBox = await page.locator(".lasso-menu").boundingBox()
  const overlap = handleBox && menuBox ? Math.min(handleBox.x + handleBox.width, menuBox.x + menuBox.width) - Math.max(handleBox.x, menuBox.x) > 1 && Math.min(handleBox.y + handleBox.height, menuBox.y + menuBox.height) - Math.max(handleBox.y, menuBox.y) > 1 : true
  const outside = handleBox && lineBox ? handleBox.x + handleBox.width / 2 > lineBox.x + lineBox.width - 2 && handleBox.y + handleBox.height / 2 < lineBox.y + 2 : false
  expect(lineBox.height >= 43.5 && lineBox.width >= 43.5, `${name}: P3-6a the selection box of a thin line is at least 44 px high`, `box ${lineBox.width.toFixed(1)} x ${lineBox.height.toFixed(1)} px`)
  expect(handleBox && handleBox.width >= 43.5 && handleBox.height >= 43.5 && outside && !overlap, `${name}: P3-6b the move handle has a 44 px target at the top right corner, outside the box, and it does not cover the menu`, `handle ${JSON.stringify(handleBox)}, menu ${JSON.stringify(menuBox)}`)
  await shot(page, "polish3-lasso-handle")
  const lassoPage = await rectOf(lassoId)
  const before = await inkOf(page, lassoId)
  const center = { x: handleBox.x + handleBox.width / 2, y: handleBox.y + handleBox.height / 2 }
  // The mouse drags the handle 120 px down.
  await page.mouse.move(center.x, center.y)
  await page.mouse.down()
  await page.mouse.move(center.x, center.y + 120, { steps: 10 })
  await page.mouse.up()
  await page.waitForTimeout(250)
  const afterMouse = await inkOf(page, lassoId)
  const mouseMoved = (afterMouse.cy - before.cy) * lassoPage.height
  expect(Math.abs(mouseMoved - 120) < 8 && Math.abs(afterMouse.cx - before.cx) < 0.01, `${name}: P3-6c a mouse drag on the handle moves the thin line 120 px`, `moved ${mouseMoved.toFixed(1)} px`)
  // The stylus drags the handle 60 px up (Pointer Events of type pen on the handle).
  const handleNow = await page.locator(".lasso-move").boundingBox()
  const penMoved = await page.evaluate(
    async ({ x, y }) => {
      const handle = document.querySelector(".lasso-move")
      const fire = (type, py) => handle.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 77, pointerType: "pen", isPrimary: true, clientX: x, clientY: py, width: 1, height: 1, button: 0, buttons: type === "pointerup" ? 0 : 1, pressure: type === "pointerup" ? 0 : 0.5 }))
      fire("pointerdown", y)
      for (let i = 1; i <= 8; i++) {
        await new Promise((r) => setTimeout(r, 12))
        fire("pointermove", y - (60 * i) / 8)
      }
      fire("pointerup", y - 60)
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
      return true
    },
    { x: handleNow.x + handleNow.width / 2, y: handleNow.y + handleNow.height / 2 },
  )
  await page.waitForTimeout(250)
  const afterPen = await inkOf(page, lassoId)
  const penShift = (afterPen.cy - afterMouse.cy) * lassoPage.height
  expect(penMoved && Math.abs(penShift + 60) < 8, `${name}: P3-6d a stylus drag on the handle moves the thin line 60 px up`, `moved ${penShift.toFixed(1)} px`)
  // Resize with the corner handle of the padded box. The flat line stays flat.
  const flat = () =>
    page.evaluate((id) => {
      const canvas = window.inkCanvas(`.page[data-page-id="${id}"]`)
      const data = window.readPixels(canvas)
      let minX = canvas.width
      let maxX = -1
      let minY = canvas.height
      let maxY = -1
      for (let y = 0; y < canvas.height; y++)
        for (let x = 0; x < canvas.width; x++)
          if (data[(y * canvas.width + x) * 4 + 3] > 0) {
            if (x < minX) minX = x
            if (x > maxX) maxX = x
            if (y < minY) minY = y
            if (y > maxY) maxY = y
          }
      return { width: maxX - minX + 1, height: maxY - minY + 1 }
    }, lassoId)
  const flatBefore = await flat()
  const corner = await page.evaluate(() => {
    const r = document.querySelector('.lasso-handle[data-corner="se"]').getBoundingClientRect()
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
  })
  await page.mouse.move(corner.x, corner.y)
  await page.mouse.down()
  await page.mouse.move(corner.x - 60, corner.y + 30, { steps: 8 })
  await page.mouse.up()
  await page.waitForTimeout(250)
  const flatAfter = await flat()
  expect(flatAfter.height <= flatBefore.height + 2 && flatAfter.width < flatBefore.width - 10, `${name}: P3-6e a resize with the corner of the padded box scales the length of the flat line and keeps it flat`, `ink ${flatBefore.width} x ${flatBefore.height} px, then ${flatAfter.width} x ${flatAfter.height} px`)
  await page.click('[data-action="lasso-delete"]')
  await backToList()

  // A picture that the loop cuts but does not hold.
  const [picId] = await openToolPdf(name, page, kit, "polish3-picture", ["Polish three, picture"])
  const png = await makePicture(page)
  await page.click('[data-action="picture"]')
  await page.setInputFiles('input[data-action="picture-file"]', png)
  await waitPictures(page, 1)
  const placed = await picturePixels(page)
  await page.click('[data-tool="lasso"]')
  await page.waitForTimeout(200)
  // A tall thin loop at the left of the picture center. It crosses the top and the bottom edge. No corner of the picture and no center is inside.
  const x0 = placed.x + placed.w * 0.2
  const x1 = placed.x + placed.w * 0.4
  const y0 = placed.y - 0.06
  const y1 = placed.y + placed.h + 0.06
  await pathPage(page, picId, [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0 + 0.01]], 63)
  const cut = await page
    .waitForFunction(() => { const el = document.querySelector(".lasso-box"); return !!el && el.getClientRects().length > 0 && el.dataset.count === "1" }, null, { timeout: 4000 })
    .then(() => true)
    .catch(() => false)
  expect(cut, `${name}: P3-5b a loop that cuts through a picture (no corner and no center inside) selects it`, `picture ${JSON.stringify(placed)}, box count ${await page.evaluate(() => document.querySelector(".lasso-box")?.dataset.count ?? "none")}`)
  // A loop that holds nothing selects nothing.
  await page.click('[data-tool="pen"]')
  await page.click('[data-tool="lasso"]')
  await pathPage(page, picId, [[0.05, 0.85], [0.2, 0.85], [0.2, 0.95], [0.05, 0.95], [0.05, 0.86]], 64)
  await page.waitForTimeout(300)
  // WHY count 0: a loop with no ink keeps its own box for the Screenshot only (lasso.ts finishLoop). No move handle shows.
  const none2 = await page.evaluate(() => {
    const el = document.querySelector(".lasso-box")
    const knob = document.querySelector(".lasso-move")
    return { count: el && el.getClientRects().length > 0 ? el.dataset.count : "none", ink: el?.dataset.ink ?? "", knob: !!knob && knob.getClientRects().length > 0 }
  })
  expect((none2.count === "none" || none2.count === "0") && !none2.knob, `${name}: P3-5c a loop that holds nothing selects nothing`, JSON.stringify(none2))
  await backToList()

  // ---- P3-7 The pinch scales the pages as one picture (Q-A 19.2 line 7) -------------------
  await openToolPdf(name, page, kit, "polish3-pinch", ["Polish three, pinch", "Second line of the page"], 12)
  await page.click('[data-tool="pen"]')
  await page.waitForTimeout(600)
  const pinch = await page.evaluate(async () => {
    const scroller = document.querySelector(".scroller")
    const content = document.querySelector(".content")
    const view = document.querySelector(".pdf-view")
    const box = scroller.getBoundingClientRect()
    const mx = box.left + box.width / 2
    const my = box.top + box.height / 2
    const first = document.querySelector('.page[data-page="1"]')
    const rect0 = first.getBoundingClientRect()
    // The page-relative place of the point between the fingers.
    const fx = (mx - rect0.left) / rect0.width
    const fy = (my - rect0.top) / rect0.height
    let layouts = 0
    const watcher = new MutationObserver((records) => {
      if (records.some((r) => r.target instanceof Element && r.target.classList.contains("page"))) layouts += 1
    })
    watcher.observe(content, { subtree: true, attributes: true, attributeFilter: ["style"] })
    const fire = (type, id, x) => scroller.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: id, pointerType: "touch", isPrimary: id === 21, clientX: x, clientY: my, width: 50, height: 50, buttons: type === "pointerup" ? 0 : 1 }))
    const zoom0 = Number(view.dataset.zoom)
    const steps = 20
    const times = []
    fire("pointerdown", 21, mx - 60)
    fire("pointerdown", 22, mx + 60)
    for (let i = 1; i <= steps; i++) {
      await new Promise((r) => setTimeout(r, 16))
      const start = performance.now()
      const half = 60 + (90 * i) / steps
      fire("pointermove", 21, mx - half)
      fire("pointermove", 22, mx + half)
      // WHY a read: it makes the browser do the style work and the layout of this move now.
      void content.getBoundingClientRect()
      times.push(performance.now() - start)
    }
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    const duringMoves = layouts
    const transformDuring = content.style.transform
    const pinchingDuring = view.classList.contains("pinching")
    const pictureRect = first.getBoundingClientRect()
    fire("pointerup", 21, mx - 150)
    fire("pointerup", 22, mx + 150)
    void content.getBoundingClientRect()
    const finalRect = first.getBoundingClientRect()
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    await new Promise((r) => setTimeout(r, 50))
    const atEnd = layouts
    watcher.disconnect()
    const sorted = [...times].sort((a, b) => a - b)
    return {
      zoom0,
      zoom1: Number(view.dataset.zoom),
      duringMoves,
      atEnd,
      transformDuring,
      pinchingDuring,
      pinchingAfter: view.classList.contains("pinching"),
      transformAfter: content.style.transform,
      mean: times.reduce((a, b) => a + b, 0) / times.length,
      worst: sorted[sorted.length - 1],
      median: sorted[Math.floor(sorted.length / 2)],
      jump: Math.max(Math.abs(pictureRect.left - finalRect.left), Math.abs(pictureRect.top - finalRect.top), Math.abs(pictureRect.width - finalRect.width), Math.abs(pictureRect.height - finalRect.height)),
      held: Math.max(Math.abs(mx - (finalRect.left + fx * finalRect.width)), Math.abs(my - (finalRect.top + fy * finalRect.height))),
      heldX: mx - (finalRect.left + fx * finalRect.width),
      heldY: my - (finalRect.top + fy * finalRect.height),
    }
  })
  const fixed = (n) => n.toFixed(2)
  expect(pinch.duringMoves === 0 && pinch.atEnd === 1, `${name}: P3-7a a 20-step pinch makes 0 layouts during the moves and 1 at the end`, `layouts during ${pinch.duringMoves}, at the end ${pinch.atEnd}; time per move (style and layout, no paint): median ${fixed(pinch.median)} ms, mean ${fixed(pinch.mean)} ms, worst ${fixed(pinch.worst)} ms`)
  expect(pinch.transformDuring.includes("scale") && pinch.pinchingDuring && pinch.transformAfter === "" && !pinch.pinchingAfter && pinch.zoom1 > pinch.zoom0 * 1.8, `${name}: P3-7b the pages are one scaled picture during the pinch and a normal layout after it`, `transform "${pinch.transformDuring}", zoom ${pinch.zoom0} -> ${pinch.zoom1}`)
  // WHY 6 px across: the two fingers move one after the other, so the center
  // shifts about 2 px between two events. That is a real pan, and the zoom
  // follows it. A zoom around the wrong point would be off by hundreds of px.
  expect(pinch.jump < 2 && Math.abs(pinch.heldX) < 6 && Math.abs(pinch.heldY) < 1.5, `${name}: P3-7c the picture and the layout match (no jump when the fingers lift), and the point between the fingers stays put`, `jump ${fixed(pinch.jump)} px, point moved x ${fixed(pinch.heldX)} px, y ${fixed(pinch.heldY)} px`)
  console.log(`    pinch ${name}: 20 moves, layouts during ${pinch.duringMoves}, at the end ${pinch.atEnd}, time per move median ${fixed(pinch.median)} ms, mean ${fixed(pinch.mean)} ms, worst ${fixed(pinch.worst)} ms`)
  await backToList()

  // ---- P3-8 The visual sweep and the overlap check (Q-A 19.2 line 8) ---------------------------
  await checkSweep(name, page, shot, kit)
}
