import {
  INIT,
  ROUND,
  SIZES,
  addPdf,
  centerOf,
  closeSettings,
  coveredControls,
  dragWith,
  editorCanvas,
  editorOpen,
  layerState,
  openPage,
  openPdf,
  openSettingsTab,
  pictureDifference,
  pictureOf,
  pointerTap,
  rectOf,
  redOf,
  outboxIds,
  queueReport,
  referenceShot,
  reportsOnHub,
  sleep,
  strokesOnPage,
  toastText,
  waitFor,
  backToList,
} from "./check-editor-visual-issues-kit.mjs"
import { checkVisualIssuesDiagram } from "./check-editor-visual-issues-diagram.mjs"
import { checkIssuePicture } from "./check-editor-issue-picture.mjs"

// The steps of unit 4.11 parts 2 and 3 (Q-A 2:10.3, Q-A 2:10.4): the round button "Report a
// visual issue", the selection, the editor, the hub files, the Settings tab, the offline wait,
// and the same on a PDF and in a diagram. X_PDF_CHECK_ONLY=visual-issues runs them, then the pen
// taps (check-editor-pen-bars.mjs) and the tint (check-editor-tint.mjs) of the same unit.
//
// Step numbers P11-13 and up. P11-1 to P11-6 are the pen taps, P11-7 to P11-12 the tint.

const TOAST_SENT = "Issue sent. Thank you."
const TOAST_SAVED = "Issue saved. It goes to the hub when you are home."
const shotLabel = (n, text) => `visual-issues-${String(n).padStart(2, "0")}-${text}`

// ---- The round button on one screen ---------------------------------------------------------

async function buttonSteps(name, page, screen, size, expect, step) {
  const label = `${screen} ${size.width}x${size.height}`
  const box = await rectOf(page, ROUND)
  const facts = await page.evaluate((selector) => {
    const node = document.querySelector(selector)
    return node ? { label: node.getAttribute("aria-label"), width: innerWidth, height: innerHeight, parent: node.parentElement?.tagName, noDraw: node.hasAttribute("data-no-draw"), exclude: node.hasAttribute("data-x-pdf-visual-issue-exclude") } : null
  }, ROUND)
  const exact = box && facts && Math.abs(box.width - 40) < 0.5 && Math.abs(box.height - 40) < 0.5 && Math.abs(facts.width - (box.x + box.width) - 16) < 0.5 && Math.abs(facts.height - (box.y + box.height) - 16) < 0.5
  expect(Boolean(exact) && facts.label === "Report a visual issue" && facts.noDraw && facts.exclude, `${name}: P11-${step} the round button is 40 x 40 px, 16 px from the bottom and right, labeled "Report a visual issue" (${label})`, JSON.stringify({ box, facts }))
  const covered = await coveredControls(page)
  expect(covered.length === 0, `${name}: P11-${step + 1} no control lies under the round button (${label})`, covered.join(", ") || "none")
}

// ---- The list screen: selection, picture, editor, send -----------------------------------------

async function listSteps(name, browser, ctx, size, problems, shot) {
  const { expect, base, kit } = ctx
  const hubData = kit.hubDataDir()
  const sizeText = `${size.width}x${size.height}`
  const { context, page } = await openPage(browser, base, size, problems)
  try {
    await addPdf(page, `Rows ${sizeText} a`)
    await addPdf(page, `Rows ${sizeText} b`)
    await buttonSteps(name, page, "file list", size, expect, 13)
    await shot(page, shotLabel(7, `round-button-list-${sizeText}`))

    // P11-15: the pointer events of the button never reach the page.
    await page.evaluate(() => {
      window.__seen = []
      for (const type of ["pointerdown", "pointerup", "touchstart", "touchend"]) document.addEventListener(type, (event) => window.__seen.push(`${type}:${event.target.dataset?.action ?? event.target.tagName}`), true)
    })
    const [bx, by] = await centerOf(page, ROUND)
    for (const kind of ["mouse", "pen", "touch"]) {
      await pointerTap(page, kind, bx, by)
      // A tap starts the selection. A second tap stops it.
      await waitFor(async () => (await layerState(page)) !== null, 2000)
      await pointerTap(page, kind, bx, by)
      await waitFor(async () => (await layerState(page)) === null, 2000)
    }
    const seen = await page.evaluate(() => window.__seen)
    expect(seen.length === 0, `${name}: P11-15 a mouse, pen or finger tap on the round button sends no pointer event to the page (${sizeText})`, seen.join(" ") || "none")

    // P11-15b: an event whose target is the window (no Node) must not throw in the tool. Polish 5 found this once.
    const errorsBefore = problems.length
    await page.evaluate(() => {
      for (const type of ["pointerdown", "pointermove", "pointerup", "pointercancel", "touchstart", "touchend"]) window.dispatchEvent(new Event(type, { bubbles: true, cancelable: true }))
    })
    await sleep(300)
    expect(problems.length === errorsBefore, `${name}: P11-15b events sent to the window cause no page error (${sizeText})`, problems.slice(errorsBefore).join(" | ") || "none")

    // P11-16: a tap dims the page. A tap on the round button stops it.
    await page.click(ROUND)
    await page.waitForSelector(".issue-layer")
    const dim = await page.evaluate(() => getComputedStyle(document.querySelector(".issue-layer")).backgroundColor)
    const alpha = Number(/rgba?\([^,]+,[^,]+,[^,]+(?:,\s*([\d.]+))?\)/.exec(dim)?.[1] ?? 1)
    const state = await layerState(page)
    const hint = await page.textContent(".issue-layer-hint")
    expect(alpha > 0.3 && alpha < 0.6 && state?.phase === "selecting" && state.pressed === "true" && /Drag over the part of the screen with the issue/.test(hint), `${name}: P11-16 a tap on the round button dims the page and asks for a drag (${sizeText})`, `dim ${dim}, ${JSON.stringify(state)}`)
    await shot(page, shotLabel(8, `selection-dim-${sizeText}`))
    await page.click(ROUND)
    expect((await layerState(page)) === null, `${name}: P11-16 a second tap on the round button stops the selection (${sizeText})`)

    // P11-17: an area under 16 x 16 px takes no picture. A tap takes none.
    await page.click(ROUND)
    await page.waitForSelector(".issue-layer")
    await dragWith(page, "mouse", [300, 200], [310, 210])
    await sleep(400)
    const small = await layerState(page)
    await dragWith(page, "mouse", [320, 220], [320, 600])
    await sleep(400)
    const thin = await layerState(page)
    expect(small?.phase === "selecting" && !(await editorOpen(page)) && thin?.phase === "selecting", `${name}: P11-17 a drag under 16 x 16 px or a thin drag takes no picture and the tool waits (${sizeText})`, `${JSON.stringify(small)} ${JSON.stringify(thin)}`)

    // P11-18: Esc drops a drag that runs. A second Esc stops the selection.
    await dragWith(page, "mouse", [200, 150], [500, 400], { release: false })
    await sleep(100)
    const during = await layerState(page)
    await shot(page, shotLabel(8, `selection-drag-${sizeText}`))
    await page.keyboard.press("Escape")
    await sleep(100)
    const dropped = await layerState(page)
    await page.mouse.up()
    await sleep(200)
    const afterUp = await layerState(page)
    await page.keyboard.press("Escape")
    await sleep(100)
    const stopped = await layerState(page)
    expect(during?.dragging === true && during.boxHidden === false && dropped && dropped.dragging === false && dropped.boxHidden === true && !(await editorOpen(page)) && afterUp?.phase === "selecting" && stopped === null, `${name}: P11-18 Esc drops a running drag and the next Esc stops the selection (${sizeText})`, `${JSON.stringify({ during, dropped, afterUp, stopped })}`)

    // P11-19: a drag selects the area with a mouse, a stylus and a finger. The picture shows the area as on screen.
    // WHY 8 px inside the edge: a real mouse event outside the window is not sent.
    const area = { x: size.width - 440, y: size.height - 300, width: 432, height: 292 }
    const reference = await referenceShot(page, area)
    const results = []
    for (const kind of ["mouse", "pen", "touch"]) {
      await pictureOf(page, area, kind)
      const canvas = await editorCanvas(page)
      results.push({ kind, width: canvas.width, height: canvas.height })
      if (kind !== "touch") await page.click('dialog.issue-editor [data-action="issue-cancel"]')
      if (kind !== "touch") await page.waitForSelector("dialog.issue-editor", { state: "detached" })
    }
    expect(results.every((r) => Math.abs(r.width - area.width) <= 1 && Math.abs(r.height - area.height) <= 1), `${name}: P11-19 a drag with a mouse, a stylus and a finger gives a picture of the area (${sizeText})`, JSON.stringify(results))
    // The editor with the picture of the last drag (a finger) is open.
    const whole = await pictureDifference(page, reference)
    const place = { x: size.width - 56 - area.x, y: size.height - 56 - area.y, width: 40, height: 40 }
    const onButton = await pictureDifference(page, reference, place)
    expect(whole >= 0 && whole < 12 && onButton >= 0 && onButton < 6, `${name}: P11-20 the picture is the area as on screen and shows neither the dim, the box nor the round button (${sizeText})`, `mean difference ${whole.toFixed(2)} of 255, at the button ${onButton.toFixed(2)}`)
    await shot(page, shotLabel(9, `editor-${sizeText}`))

    // P11-21: the red pen. Even width, undo and clear.
    const canvasBox = await rectOf(page, "dialog.issue-editor canvas")
    const row = (fy) => canvasBox.y + canvasBox.height * fy
    const col = (fx) => canvasBox.x + canvasBox.width * fx
    await dragWith(page, "mouse", [col(0.2), row(0.3)], [col(0.8), row(0.3)])
    const strokesAfterMouse = (await editorCanvas(page)).strokes
    const afterMouse = await redOf(page, Math.round((await editorCanvas(page)).width * 0.5))
    await dragWith(page, "pen", [col(0.2), row(0.5)], [col(0.8), row(0.5)], { pointerId: 931 })
    await dragWith(page, "touch", [col(0.2), row(0.7)], [col(0.8), row(0.7)], { pointerId: 932 })
    const three = (await editorCanvas(page)).strokes
    const scale = (await editorCanvas(page)).width / canvasBox.width
    const crossing = await redOf(page, Math.round((await editorCanvas(page)).width * 0.5))
    const expected = 3 * scale
    expect(strokesAfterMouse === 1 && three === 3 && afterMouse.count > 100 && crossing.runs.length === 3 && crossing.runs.every((w) => Math.abs(w - expected) <= 1.5), `${name}: P11-21 the red pen draws with a mouse, a stylus and a finger, with an even width of 3 px on the screen (${sizeText})`, `strokes ${strokesAfterMouse}/${three}, red ${afterMouse.count}, thickness ${crossing.runs.join(",")} (expected ${expected.toFixed(1)})`)
    await page.click('dialog.issue-editor [data-action="issue-undo"]')
    const afterUndo = (await editorCanvas(page)).strokes
    await page.click('dialog.issue-editor [data-action="issue-clear"]')
    const afterClear = (await editorCanvas(page)).strokes
    const redLeft = (await redOf(page, 0)).count
    expect(afterUndo === 2 && afterClear === 0 && redLeft === 0, `${name}: P11-21 Undo removes the last stroke and Clear removes all (${sizeText})`, `after Undo ${afterUndo}, after Clear ${afterClear}, red pixels ${redLeft}`)
    await dragWith(page, "mouse", [col(0.15), row(0.2)], [col(0.85), row(0.8)])

    // P11-22: the comment is required, 1 to 5,000 characters.
    const sendDisabled = () => page.$eval('dialog.issue-editor [data-action="issue-send"]', (el) => el.disabled)
    const emptyOff = await sendDisabled()
    await page.fill('dialog.issue-editor [data-field="issue-comment"]', "   ")
    const blankOff = await sendDisabled()
    await page.fill('dialog.issue-editor [data-field="issue-comment"]', "x".repeat(5100))
    const length = await page.$eval('dialog.issue-editor [data-field="issue-comment"]', (el) => el.value.length)
    const counter = await page.textContent('dialog.issue-editor [data-field="issue-counter"]')
    const longOn = !(await sendDisabled())
    const labels = await page.$$eval("dialog.issue-editor button", (nodes) => nodes.map((n) => n.textContent))
    expect(emptyOff && blankOff && length === 5000 && counter === "5000 of 5000 characters" && longOn && labels.join("|") === "Undo|Clear|Cancel|Send issue", `${name}: P11-22 the comment is required, stops at 5,000 characters, and the buttons are Undo, Clear, Cancel, Send issue (${sizeText})`, `empty off ${emptyOff}, blank off ${blankOff}, length ${length}, "${counter}", labels ${labels.join("|")}`)

    // P11-23: Send issue. The toast, the files on the hub and the fields.
    const before = reportsOnHub(hubData).length
    const comment = `The tag row is cut off at ${sizeText}.`
    await page.fill('dialog.issue-editor [data-field="issue-comment"]', comment)
    await page.click('dialog.issue-editor [data-action="issue-send"]')
    await page.waitForSelector("dialog.issue-editor", { state: "detached", timeout: 20_000 })
    const toast = await toastText(page)
    await shot(page, shotLabel(10, `toast-sent-${sizeText}`))
    const sent = await waitFor(() => reportsOnHub(hubData).length === before + 1, 10_000)
    const stored = reportsOnHub(hubData).at(-1)
    const report = stored?.report
    const png = stored?.picture
    const isPng = png && png.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    expect(toast === TOAST_SENT && sent, `${name}: P11-23 Send issue shows "Issue sent. Thank you." and the hub stores one report (${sizeText})`, `toast "${toast}", reports ${reportsOnHub(hubData).length}`)
    expect(
      report && stored.files.join(",") === "picture.png,report.json" && report.version === 1 && report.status === "Open" && report.comment === comment && report.screen === "File list" && report.window.width === size.width && report.window.height === size.height && report.resolution === null && /^\d{8}T\d{6}Z-[0-9a-f]{6}$/.test(report.id) && report.id === stored.id && typeof report.theme === "string" && typeof report.device === "string" && report.picture.file === "picture.png" && report.picture.bytes === png.length && Math.abs(report.picture.width - area.width) <= 1 && isPng,
      `${name}: P11-23 the report has the fields of the oc2 skill and its picture is a PNG of the area (${sizeText})`,
      JSON.stringify(report),
    )

    // P11-24: the Settings tab lists the report with Mark resolved.
    await openSettingsTab(page)
    await page.waitForSelector(".settings-body[data-section='issues'] .issue-card")
    const countLine = await page.textContent('.settings-body[data-section="issues"] [data-line="issue-count"] .settings-value')
    const card = await page.evaluate((id) => {
      const node = document.querySelector(`.issue-card[data-id="${id}"]`)
      if (!node) return null
      const img = node.querySelector("img")
      return { text: node.textContent, status: node.dataset.status, buttons: [...node.querySelectorAll("button")].map((b) => b.textContent), loaded: img?.complete && img.naturalWidth > 0, hasNote: Boolean(node.querySelector('[data-field="issue-note"]')) }
    }, report.id)
    await waitFor(async () => (await page.evaluate((id) => document.querySelector(`.issue-card[data-id="${id}"] img`)?.naturalWidth ?? 0, report.id)) > 0, 8000)
    const loaded = await page.evaluate((id) => (document.querySelector(`.issue-card[data-id="${id}"] img`)?.naturalWidth ?? 0) > 0, report.id)
    expect(/\d+ open, \d+ resolved/.test(countLine ?? "") && card && card.status === "Open" && card.text.includes(comment) && card.text.includes("File list") && card.buttons.join("|") === "Mark resolved" && card.hasNote && loaded, `${name}: P11-24 the Settings tab Visual issues shows the open count, the picture, the comment, the screen and Mark resolved (${sizeText})`, JSON.stringify({ countLine, card, loaded }))
    await shot(page, shotLabel(11, `settings-visual-issues-${sizeText}`))
    await page.fill(`.issue-card[data-id="${report.id}"] [data-field="issue-note"]`, "Fixed in commit abc1234. Checked here.")
    await page.click(`.issue-card[data-id="${report.id}"] [data-action="issue-resolve"]`)
    await page.waitForSelector(`.issue-card[data-id="${report.id}"][data-status="Resolved"]`, { timeout: 10_000 })
    const resolved = reportsOnHub(hubData).find((r) => r.id === report.id)?.report
    const resolvedText = await page.textContent(`.issue-card[data-id="${report.id}"] [data-field="issue-resolution"]`)
    const resolvedButtons = await page.$$eval(`.issue-card[data-id="${report.id}"] button`, (nodes) => nodes.length)
    const count2 = await page.textContent('.settings-body[data-section="issues"] [data-line="issue-count"] .settings-value')
    const order = await page.$$eval(".settings-body[data-section='issues'] .issue-card", (nodes) => nodes.map((n) => n.dataset.status))
    expect(resolved?.status === "Resolved" && resolved.resolution?.note === "Fixed in commit abc1234. Checked here." && /Fixed in commit abc1234/.test(resolvedText) && resolvedButtons === 0 && /\d+ resolved/.test(count2 ?? "") && order.join(",") === [...order].sort((a, b) => (a === "Open" ? -1 : 1) - (b === "Open" ? -1 : 1)).join(","), `${name}: P11-25 Mark resolved saves the note and the report stays on the list with no button (${sizeText})`, JSON.stringify({ resolved: resolved?.resolution, resolvedText, resolvedButtons, count2, order }))
    await closeSettings(page)
  } finally {
    await context.close().catch(() => undefined)
  }
}

// ---- The PDF screen: 40 pages -----------------------------------------------------------------

async function pdfSteps(name, browser, ctx, size, problems, shot) {
  const { expect, base, kit } = ctx
  const hubData = kit.hubDataDir()
  const sizeText = `${size.width}x${size.height}`
  const { context, page } = await openPage(browser, base, size, problems)
  try {
    const title = `Forty pages ${sizeText}`
    await addPdf(page, title, 40)
    await openPdf(page, title)
    await buttonSteps(name, page, "PDF view", size, expect, 26)
    await shot(page, shotLabel(12, `round-button-pdf-${sizeText}`))

    // P11-28: a touch on the round button never draws. The pen tool is on and the button lies over page 1.
    await page.click('.view-bar [data-tool="pen"]')
    await page.evaluate(() => {
      window.__seen = []
      for (const type of ["pointerdown", "pointerup", "touchstart", "touchend"]) document.addEventListener(type, (event) => window.__seen.push(type), true)
    })
    const [bx, by] = await centerOf(page, ROUND)
    const before = await strokesOnPage(page)
    for (const kind of ["pen", "touch", "mouse"]) {
      await dragWith(page, kind, [bx - 6, by - 6], [bx + 6, by + 6], { pointerId: 940 })
      // A drag on the button starts the selection. A tap stops it.
      await waitFor(async () => (await layerState(page)) !== null, 1500)
      await page.click(ROUND)
      await waitFor(async () => (await layerState(page)) === null, 1500)
    }
    await sleep(500)
    const seen = await page.evaluate(() => window.__seen)
    expect((await strokesOnPage(page)) === before && seen.length === 0, `${name}: P11-28 a pen, finger or mouse drag on the round button draws no stroke on the PDF (${sizeText})`, `strokes ${before} to ${await strokesOnPage(page)}, events that reached the page: ${seen.join(" ") || "none"}`)

    // P11-29: the picture of a PDF area with 40 pages in the document, and the time that it takes.
    await page.click('.view-bar [data-tool="pen"]')
    const area = { x: size.width - 440, y: size.height - 300, width: 432, height: 292 }
    const reference = await referenceShot(page, area)
    const started = Date.now()
    await pictureOf(page, area, "mouse", 90_000)
    const took = Date.now() - started
    const whole = await pictureDifference(page, reference)
    const onButton = await pictureDifference(page, reference, { x: size.width - 56 - area.x, y: size.height - 56 - area.y, width: 40, height: 40 })
    const canvas = await editorCanvas(page)
    expect(whole >= 0 && whole < 12 && onButton >= 0 && onButton < 6 && took < 30_000 && Math.abs(canvas.width - area.width) <= 1, `${name}: P11-29 the picture of a PDF with 40 pages shows the page as on screen, without the round button, in under 30 s (${sizeText})`, `difference ${whole.toFixed(2)}, at the button ${onButton.toFixed(2)}, ${took} ms`)
    await shot(page, shotLabel(13, `editor-pdf-${sizeText}`))
    const comment = `The page number looks small at ${sizeText}.`
    const count = reportsOnHub(hubData).length
    await page.fill('dialog.issue-editor [data-field="issue-comment"]', comment)
    await page.click('dialog.issue-editor [data-action="issue-send"]')
    await page.waitForSelector("dialog.issue-editor", { state: "detached", timeout: 20_000 })
    await waitFor(() => reportsOnHub(hubData).length === count + 1, 10_000)
    const stored = reportsOnHub(hubData).at(-1)?.report
    expect(stored?.screen === "PDF view" && stored.comment === comment && typeof stored.zoom === "number" && stored.zoom > 0 && stored.window.width === size.width, `${name}: P11-30 a report from the PDF view names the screen "PDF view" and the zoom (${sizeText})`, JSON.stringify(stored))
    await backToList(page)
  } finally {
    await context.close().catch(() => undefined)
  }
}

// ---- A broken image, the offline wait and the start of the page ----------------------------------

async function waitSteps(name, browser, ctx, size, problems, shot) {
  const { expect, base, kit } = ctx
  const hubData = kit.hubDataDir()
  const sizeText = `${size.width}x${size.height}`
  const { context, page } = await openPage(browser, base, size, problems)
  const area = { x: 40, y: 80, width: 432, height: 292 }
  const posts = []
  page.on("response", (response) => {
    const request = response.request()
    if (request.method() === "POST" && /\/visual-issues$/.test(request.url())) posts.push({ status: response.status(), id: (() => { try { return JSON.parse(request.postData() ?? "{}").id } catch { return null } })() })
  })
  try {
    // P11-31: an image that does not load must not stop the picture.
    await page.evaluate(() => {
      const wrap = document.createElement("div")
      wrap.id = "broken-images"
      wrap.style.cssText = "position:fixed;left:60px;top:120px;z-index:5;display:flex;gap:8px;background:#fff;padding:8px"
      for (const src of ["/nope.png", "https://localhost:1/x.png", "data:image/png;base64,AAAA"]) {
        const img = document.createElement("img")
        img.src = src
        img.width = 40
        img.height = 40
        wrap.append(img)
      }
      document.body.append(wrap)
    })
    await sleep(500)
    await pictureOf(page, area, "mouse", 45_000)
    const canvas = await editorCanvas(page)
    const errors = problems.filter((text) => /object Event/.test(text))
    expect(canvas.width > 0 && errors.length === 0, `${name}: P11-31 a page with images that do not load still gives a picture (${sizeText})`, `canvas ${canvas.width}x${canvas.height}, errors ${errors.join(" | ") || "none"}`)
    await page.click('dialog.issue-editor [data-action="issue-cancel"]')
    await page.evaluate(() => document.getElementById("broken-images")?.remove())
    await page.waitForSelector("dialog.issue-editor", { state: "detached" })

    // P11-32: the hub is not reachable. The report waits on the device.
    const before = reportsOnHub(hubData).length
    const waitingComment = `This report waits for the hub at ${sizeText}.`
    let toast = ""
    let waiting = []
    let onHubWhileOff = -1
    let waitingLine = ""
    let hubLine = ""
    let stillWaiting = -1
    await kit.withServerOff(async () => {
      await pictureOf(page, area, "mouse", 45_000)
      await page.fill('dialog.issue-editor [data-field="issue-comment"]', waitingComment)
      await page.click('dialog.issue-editor [data-action="issue-send"]')
      await page.waitForSelector("dialog.issue-editor", { state: "detached", timeout: 30_000 })
      toast = await toastText(page)
      await shot(page, shotLabel(14, `toast-saved-${sizeText}`))
      waiting = await outboxIds(page)
      onHubWhileOff = reportsOnHub(hubData).length
      await openSettingsTab(page)
      await page.waitForSelector('.settings-body[data-section="issues"] [data-line="issue-waiting"]', { timeout: 10_000 }).catch(() => undefined)
      waitingLine = (await page.textContent('.settings-body[data-section="issues"] [data-line="issue-waiting"]').catch(() => "")) ?? ""
      hubLine = (await page.textContent('.settings-body[data-section="issues"] [data-line="issue-error"]').catch(() => "")) ?? ""
      await shot(page, shotLabel(15, `settings-waiting-${sizeText}`))
      await closeSettings(page)
      // WHY a pause: the device tries again by the clock while the hub is off. It must keep the report.
      await sleep(2500)
      stillWaiting = (await outboxIds(page)).length
    })
    expect(toast === TOAST_SAVED && waiting.length === 1 && onHubWhileOff === before && /waits on this device/.test(waitingLine) && /The hub did not answer\. The list shows when you are home\./.test(hubLine) && stillWaiting === 1, `${name}: P11-32 with the hub off the report waits on the device, the toast and the Settings tab say so (${sizeText})`, `toast "${toast}", outbox ${waiting.length}, hub reports ${onHubWhileOff} (was ${before}), line "${waitingLine}", hub line "${hubLine}"`)

    // P11-33: the hub is back. The device sends the report once.
    const arrived = await waitFor(() => reportsOnHub(hubData).length === before + 1, 20_000)
    await waitFor(async () => (await outboxIds(page)).length === 0, 10_000)
    await page.evaluate(() => {
      for (let i = 0; i < 3; i += 1) window.dispatchEvent(new Event("online"))
    })
    await sleep(2500)
    const sentIds = posts.filter((post) => post.status === 200 || post.status === 201).map((post) => post.id)
    const mine = reportsOnHub(hubData).filter((r) => r.report.comment === waitingComment)
    expect(arrived && (await outboxIds(page)).length === 0 && mine.length === 1 && new Set(sentIds).size === sentIds.length && sentIds.length >= 1 && reportsOnHub(hubData).length === before + 1, `${name}: P11-33 when the hub is back the device sends the waiting report once and clears it (${sizeText})`, `hub ${reportsOnHub(hubData).length} (was ${before}), copies ${mine.length}, answers ${JSON.stringify(posts.slice(-4))}`)

    // P11-34: a report that waited when the page closed goes at the next start.
    const id = `20261123T000000Z-${Math.floor(Math.random() * 0xffffff).toString(16).padStart(6, "0")}`
    await queueReport(page, id, `A report from the outbox at ${sizeText}.`)
    const queued = (await outboxIds(page)).includes(id)
    await page.reload()
    await page.waitForSelector("body[data-ready='1']", { timeout: 20_000 })
    const delivered = await waitFor(() => reportsOnHub(hubData).some((r) => r.id === id), 15_000)
    await waitFor(async () => !(await outboxIds(page)).includes(id), 5000)
    const copy = reportsOnHub(hubData).filter((r) => r.id === id)
    expect(queued && delivered && copy.length === 1 && copy[0].report.createdAt && !(await outboxIds(page)).includes(id), `${name}: P11-34 a report from the outbox goes to the hub when the page starts (${sizeText})`, `queued ${queued}, delivered ${delivered}, copies ${copy.length}`)
  } finally {
    await context.close().catch(() => undefined)
  }
}

export async function checkVisualIssues(name, browser, ctx) {
  const { expect, shotFile } = ctx
  const problems = []
  const shot = async (page, label) => {
    const file = shotFile(label)
    await page.screenshot({ path: file })
    console.log(`      screenshot ${file}`)
  }
  try {
    // `X_PDF_CHECK_ONLY=issue-picture` runs only the ink in the picture (unit 4.12 part D).
    const only = process.env.X_PDF_CHECK_ONLY === "issue-picture"
    if (!only) {
      for (const size of SIZES) {
        await listSteps(name, browser, ctx, size, problems, shot)
        await pdfSteps(name, browser, ctx, size, problems, shot)
        await waitSteps(name, browser, ctx, size, problems, shot)
      }
      await checkVisualIssuesDiagram(name, browser, ctx, problems, shot)
    }
    await checkIssuePicture(name, browser, ctx, problems)
  } catch (error) {
    console.log(`      problems so far: ${problems.slice(0, 5).join(" | ") || "none"}`)
    throw error
  }
  expect(problems.length === 0, `${name}: P11-40 the visual issue steps cause no page error or console error`, problems.slice(0, 3).join(" | "))
}
