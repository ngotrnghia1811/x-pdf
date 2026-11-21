import path from "node:path"
import { createRequire } from "node:module"
import { openToolPdf, exportedFacts } from "./check-editor-textbox.mjs"

const require = createRequire(new URL("../packages/editor/package.json", import.meta.url))
const { PDFDocument, PDFArray, PDFRawStream, decodePDFRawStream } = require("@cantoo/pdf-lib")

export const fingerTaps = (page, count, fingers = 2, gap = 70) => page.evaluate(async ({ count, fingers, gap }) => {
  const el = document.querySelector(".scroller")
  const r = el.getBoundingClientRect()
  const fire = (type, i) => el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 811 + i, pointerType: "touch", clientX: r.left + 150 + i * 60, clientY: r.top + 220, width: 50, height: 50, buttons: type === "pointerup" ? 0 : 1 }))
  for (let tap = 0; tap < count; tap++) {
    for (let i = 0; i < fingers; i++) fire("pointerdown", i)
    await new Promise((resolve) => setTimeout(resolve, 35))
    for (let i = 0; i < fingers; i++) fire("pointerup", i)
    if (tap < count - 1) await new Promise((resolve) => setTimeout(resolve, gap))
  }
}, { count, fingers, gap })

// WHY a separate context: this check needs a real DPR of 2, not a CSS zoom.
export async function checkPen(name, parent, shot, kit) {
  const { expect, logDir, dragPage } = kit
  const context = await parent.context().browser().newContext({ ignoreHTTPSErrors: true, hasTouch: true, serviceWorkers: "block", deviceScaleFactor: 2, viewport: { width: 768, height: 1024 } })
  const logs = []
  const errors = []
  await context.route("**/log", async (route) => {
    logs.push(...(route.request().postDataJSON()?.lines ?? []))
    await route.fulfill({ status: 204, body: "" })
  })
  await context.tracing.start({ screenshots: true, snapshots: true })
  const page = await context.newPage()
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "onLine", { configurable: true, get: () => true })
    Object.defineProperty(navigator, "maxTouchPoints", { configurable: true, get: () => 5 })
  })
  page.on("pageerror", (error) => errors.push(error.message))
  try {
    // WHY the address without the hash: see check-editor-polish5.mjs (a deep link opens a PDF late).
    await page.goto(parent.url().split("#")[0])
    await page.waitForSelector("body[data-ready='1']")
    await page.waitForSelector(".list-bar", { state: "visible" })
    const [id] = await openToolPdf(name, page, kit, `pen-${name}`, ["Sharp text HILL at four times zoom", "Round dots and even stroke ends"])
    await page.setViewportSize({ width: 768, height: 1024 })
    await page.click('[data-action="fit"]')
    await page.click('[data-tool="pen"]')
    // WHY a known width: diameter and end-width checks need a physical reference.
    await kit.tapSlider(page, (4 - 0.5) / 7.5)
    const count = () => kit.strokesOf(page, id)
    for (let i = 0; i < 3; i++) await dragPage(page, id, { pointerType: "pen", pointerId: 820 + i, from: [0.2, 0.3 + i * 0.05], to: [0.4, 0.3 + i * 0.05], steps: 8 })
    await fingerTaps(page, 4)
    const undo = await count()
    await fingerTaps(page, 2, 3)
    const redo = await count()
    await page.waitForTimeout(500)
    await fingerTaps(page, 2, 2, 500)
    await page.waitForTimeout(500)
    const slow = await count()
    expect(undo === 1 && redo === 2 && slow === 2, `${name}: PEN-1 fast pairs and a slow pair`, `3 -> ${undo} -> ${redo} -> ${slow}, undo ${3 - undo}, redo ${redo - undo}`)
    await page.waitForTimeout(5200)
    const runs = logs.filter((line) => line.kind === "finger-taps").map((line) => line.text)
    expect(runs.filter((line) => line.includes("fingers 2, taps 4, action undo")).length === 1 && runs.filter((line) => line.includes("fingers 3, taps 2, action redo")).length === 1 && runs.filter((line) => line.includes("taps 1, action none")).length === 2, `${name}: PEN-2 one private log line per run`, JSON.stringify(runs))

    const measurements = await page.evaluate(async () => {
      const scroller = document.querySelector(".scroller")
      const page = document.querySelector('.page[data-page="1"]')
      const r = page.getBoundingClientRect()
      const dpr = devicePixelRatio
      const live = document.querySelector(".local-ink")
      const liveRect = live.getBoundingClientRect()
      const wait = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      const fire = (type, x, y, predicted = []) => {
        const event = new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 850, pointerType: "pen", isPrimary: true, clientX: x, clientY: y, width: 0.5, height: 0.5, pressure: 0.12, buttons: type === "pointerup" ? 0 : 1, button: 0 })
        if (type === "pointermove") {
          const previous = new PointerEvent(type, { clientX: x - 0.15, clientY: y, pointerType: "pen", pressure: 0.12 })
          Object.defineProperty(event, "getCoalescedEvents", { value: () => [previous, event] })
          Object.defineProperty(event, "getPredictedEvents", { value: () => predicted.map((dx) => new PointerEvent(type, { clientX: x + dx, clientY: y, pointerType: "pen" })) })
        }
        scroller.dispatchEvent(event)
      }
      const pixels = (canvas, box) => {
        const copy = document.createElement("canvas")
        copy.width = box.w
        copy.height = box.h
        const ctx = copy.getContext("2d", { willReadFrequently: true })
        ctx.drawImage(canvas, -box.x, -box.y)
        return ctx.getImageData(0, 0, box.w, box.h).data
      }
      const rows = []
      let backwards = 0, disappearing = 0, blank = 0, frames = 0, gaps = 0
      let predictedBackwards = 0
      const reference = document.createElement("canvas")
      reference.width = 100
      reference.height = 48
      const referenceCtx = reference.getContext("2d", { willReadFrequently: true })
      let predictedPixelsLost = 0
      for (const [index, length] of [2, 4, 8, 12, 20].entries()) {
        const x = r.left + 140
        const y = r.top + 400 + index * 30
        const box = { x: Math.round((x - liveRect.left - 12) * dpr), y: Math.round((y - liveRect.top - 12) * dpr), w: 100, h: 48 }
        let old = null, oldEnd = -1, referenceEnd = -1, referencePixels = null
        let active = true
        const sample = () => {
          if (!active) return
          const data = pixels(live, box)
          let end = -1
          for (let p = 0; p < data.length; p += 4) {
            if (data[p + 3] > 200) end = Math.max(end, (p / 4) % box.w)
            if (old?.[p + 3] > 200 && data[p + 3] < 128) disappearing++
          }
          if (end < oldEnd) backwards++
          oldEnd = Math.max(oldEnd, end)
          old = data
          frames++
          requestAnimationFrame(sample)
        }
        fire("pointerdown", x, y)
        await wait()
        requestAnimationFrame(sample)
        for (let i = 1; i <= 6; i++) {
          // Two 8.3 ms samples per 60 Hz frame model the stylus sample rate.
          await new Promise((resolve) => setTimeout(resolve, 16.7))
          const dx = length * i / 6
          const ahead = i % 2 ? 9 : 0
          const nextReferenceEnd = dx + ahead
          if (nextReferenceEnd < referenceEnd) predictedBackwards++
          referenceEnd = nextReferenceEnd
          referenceCtx.clearRect(0, 0, 100, 48)
          referenceCtx.lineWidth = 10
          referenceCtx.lineCap = "round"
          referenceCtx.beginPath()
          referenceCtx.moveTo(24, 24)
          referenceCtx.lineTo(24 + nextReferenceEnd * dpr, 24)
          referenceCtx.stroke()
          const nextPixels = referenceCtx.getImageData(0, 0, 100, 48).data
          for (let p = 3; p < nextPixels.length; p += 4) if (referencePixels?.[p] > 200 && nextPixels[p] < 128) predictedPixelsLost++
          referencePixels = nextPixels
          fire("pointermove", x + dx, y, [ahead])
        }
        await wait()
        active = false
        const finalLive = pixels(live, box)
        for (let column = 24; column <= Math.floor(24 + length * dpr); column++) {
          if (!Array.from({ length: box.h }, (_, row) => finalLive[(row * box.w + column) * 4 + 3]).some((alpha) => alpha > 100)) gaps++
        }
        const endAt = Math.round((12 + length * 0.95) * dpr)
        const middleAt = Math.round((12 + length * 0.5) * dpr)
        const width = (column) => {
          let total = 0
          for (let row = 0; row < box.h; row++) total += finalLive[(row * box.w + column) * 4 + 3] / 255
          return total
        }
        rows.push({ length, middle: width(middleAt), end: width(endAt), ratio: width(endAt) / width(middleAt) })
        // WHY hook clearRect: test the exact handoff, not only the next screenshot.
        const ctx = live.getContext("2d")
        const clear = ctx.clearRect
        ctx.clearRect = function (...args) {
          const saved = page.querySelector(':scope > .page-ink')
          const data = saved.getContext("2d").getImageData(0, 0, saved.width, saved.height).data
          const sx = Math.round((x + length / 2 - r.left) / r.width * saved.width)
          const sy = Math.round((y - r.top) / r.height * saved.height)
          if (data[(sy * saved.width + sx) * 4 + 3] < 100) blank++
          return clear.apply(this, args)
        }
        fire("pointerup", x + length + 0.5, y + 0.5)
        ctx.clearRect = clear
        await wait()
      }
      // A dot with no move bypasses both grow and shape recognition.
      const x = r.left + 280, y = r.top + 450
      fire("pointerdown", x, y)
      await wait()
      const box = { x: Math.round((x - liveRect.left - 15) * dpr), y: Math.round((y - liveRect.top - 15) * dpr), w: 60, h: 60 }
      const data = pixels(live, box)
      let x0 = 60, x1 = -1, y0 = 60, y1 = -1
      for (let i = 0; i < 3600; i++) if (data[i * 4 + 3] > 127) { x0 = Math.min(x0, i % 60); x1 = Math.max(x1, i % 60); y0 = Math.min(y0, Math.floor(i / 60)); y1 = Math.max(y1, Math.floor(i / 60)) }
      fire("pointerup", x, y)
      await wait()
      const scale = r.width / 612
      const expected = Number(document.querySelector('.size-slider').getAttribute('aria-valuenow')) * scale * dpr
      return { backwards, disappearing, blank, frames, gaps, predictedBackwards, predictedPixelsLost, rows, origin: { x: 140 / scale, y: 400 / scale }, dot: { width: x1 - x0 + 1, height: y1 - y0 + 1, expected } }
    })
    expect(measurements.backwards === 0 && measurements.disappearing === 0 && measurements.frames > 10, `${name}: PEN-3 real samples never retreat or lose shown ink`, JSON.stringify({ backwards: measurements.backwards, disappearing: measurements.disappearing, frames: measurements.frames, predictedReferenceRetreats: measurements.predictedBackwards, predictedReferencePixelsLost: measurements.predictedPixelsLost }))
    await shot(page, "pen-short-strokes")
    expect(measurements.gaps === 0 && measurements.rows.every((row) => row.ratio >= 0.9), `${name}: PEN-4 stroke ends keep at least 90 percent width`, JSON.stringify({ rows: measurements.rows, gaps: measurements.gaps }))
    expect(Math.abs(measurements.dot.width - measurements.dot.expected) <= 1.5 && Math.abs(measurements.dot.height - measurements.dot.expected) <= 1.5 && Math.abs(measurements.dot.width - measurements.dot.height) <= 1, `${name}: PEN-5 pen tap diameter equals line width`, JSON.stringify(measurements.dot))
    await shot(page, "pen-dot")
    expect(measurements.blank === 0, `${name}: PEN-6 saved pixels exist before the live clear`, `blank handoffs ${measurements.blank}`)

    const edges = () => page.evaluate(() => {
      const page = document.querySelector('.page[data-page="1"]')
      const detail = page.querySelector('.page-detail')
      const pdf = detail?.querySelector('.detail-pdf') ?? page.querySelector(':scope > .page-pdf')
      const pen = detail?.querySelector('.page-ink') ?? page.querySelector(':scope > .page-ink')
      const sharpness = (canvas, alpha) => {
        const ctx = canvas.getContext("2d", { willReadFrequently: true })
        const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data
        const values = []
        for (let y = 1; y < canvas.height - 1; y += 2) {
          let start = -1
          for (let x = 1; x < canvas.width - 1; x++) {
            const i = (y * canvas.width + x) * 4
            const value = alpha ? data[i + 3] / 255 : (255 - data[i]) / 255
            if (value < 0.1) start = x
            else if (value >= 0.9 && start >= 0) { const distance = x - start; if (distance < 10) values.push(distance); start = -1 }
          }
        }
        values.sort((a, b) => a - b)
        return values.length ? values[Math.floor(values.length / 2)] : null
      }
      const base = page.querySelector(':scope > .page-pdf')
      const local = document.querySelector('.local-ink')
      const scale = base.getBoundingClientRect().width / 612
      return { detail: !!detail, zoom: Number(document.querySelector('.pdf-view').dataset.zoom), dpr: devicePixelRatio, ppcss: pdf.width / pdf.getBoundingClientRect().width, old: Math.sqrt(16_777_216 / (612 * 792)) / scale, base: base.width / base.getBoundingClientRect().width, live: local.width / local.getBoundingClientRect().width, pdfEdge: sharpness(pdf, false), penEdge: sharpness(pen, true), canvases: [...document.querySelectorAll('canvas')].reduce((sum, c) => sum + c.width * c.height, 0) }
    })
    const fit = await edges()
    await page.evaluate(() => {
      const r = document.querySelector('.scroller').getBoundingClientRect()
      const page = document.querySelector('.page').getBoundingClientRect()
      document.querySelector('.scroller').dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, ctrlKey: true, deltaY: -Math.log(4) / 0.01, clientX: page.left + page.width * 0.3, clientY: page.top + page.height * 0.55 }))
    })
    await page.waitForSelector('.page-detail', { timeout: 20000 })
    await page.evaluate(({ x, y }) => {
      const p = document.querySelector('.page')
      const s = document.querySelector('.scroller')
      const scale = p.getBoundingClientRect().width / 612
      s.scrollLeft = p.offsetLeft + x * scale - 150
      s.scrollTop = p.offsetTop + y * scale - 280
    }, measurements.origin)
    await page.waitForTimeout(500)
    const zoom = await edges()
    await shot(page, "pen-ends-4x")
    await shot(page, "zoom-4x-detail")
    // Put the PDF text in the viewport, then crop the real sharp tile.
    await page.evaluate(() => { const p = document.querySelector('.page'); const s = document.querySelector('.scroller'); s.scrollTop = p.offsetTop + 150; s.scrollLeft = 250 })
    await page.waitForTimeout(900)
    const textZoom = await edges()
    expect(zoom.zoom === 4 && zoom.detail && zoom.ppcss >= 1.9 && zoom.live >= 1.9 && zoom.ppcss > zoom.old && Math.max(zoom.canvases, textZoom.canvases) <= 64_000_000 && zoom.penEdge !== null && textZoom.pdfEdge !== null, `${name}: PEN-7 sharp 4x detail and canvas budget`, JSON.stringify({ fit, zoom, textZoom }))
    await page.screenshot({ path: path.join(logDir, `editor-${name}-zoom-4x-text.png`), clip: { x: 100, y: 250, width: 560, height: 220 } })
    await page.click('[data-action="fit"]')
    await page.waitForTimeout(500)
    expect(await page.locator('.page-detail').count() === 0, `${name}: PEN-8 fit width frees the sharp tile`)
    await page.click('[data-tool="highlighter"]')
    await dragPage(page, id, { pointerType: "pen", pointerId: 899, from: [0.2, 0.7], to: [0.6, 0.7], steps: 10 })
    await page.evaluate(() => { Object.defineProperty(navigator, "canShare", { configurable: true, value: () => false }) })
    const exported = await exportedFacts(page, path.join(logDir, `editor-${name}-pen-export.pdf`), () => page.click('[data-action="toolbar-export"]'))
    const doc = await PDFDocument.load(exported.bytes)
    const streams = doc.getPage(0).node.Contents()
    let content = ""
    if (streams instanceof PDFArray) for (let i = 0; i < streams.size(); i++) { const stream = streams.lookup(i); if (stream instanceof PDFRawStream) content += Buffer.from(decodePDFRawStream(stream).decode()).toString("latin1") }
    expect((content.match(/1 J\n1 j/g) ?? []).length >= 2 && content.includes("\nS") && exported.text.includes("Sharp text HILL"), `${name}: PEN-9 Export holds round stroked paths and selectable PDF text`, `round paths ${(content.match(/1 J\n1 j/g) ?? []).length}, text ${exported.text}`)
    expect(errors.length === 0, `${name}: PEN-10 no page errors`, errors.join(" | "))
  } finally {
    await context.tracing.stop({ path: path.join(logDir, `editor-${name}-pen-trace.zip`) })
    await context.close()
  }
}
