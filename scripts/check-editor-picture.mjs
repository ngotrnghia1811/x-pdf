import path from "node:path"
import { writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { exportedFacts, openToolPdf, pageItems, pathPage, tapPage } from "./check-editor-textbox.mjs"

const require = createRequire(new URL("../packages/editor/package.json", import.meta.url))
const pdfjs = await import(require.resolve("pdfjs-dist/legacy/build/pdf.mjs"))
const canvasRequire = createRequire(require.resolve("pdfjs-dist/package.json"))

export async function makePicture(page, type = "image/png", width = 200, height = 100) {
  const base64 = await page.evaluate(({ type, width, height }) => {
    const canvas = document.createElement("canvas")
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext("2d")
    ctx.fillStyle = "#ed2020"
    ctx.fillRect(0, 0, width / 2, height)
    ctx.fillStyle = "#2020ed"
    ctx.fillRect(width / 2, 0, width / 2, height)
    if (type === "image/png") ctx.clearRect(0, 0, width / 10, height / 10)
    return canvas.toDataURL(type).split(",")[1]
  }, { type, width, height })
  return { name: type === "image/png" ? "picture.png" : "picture.jpg", mimeType: type, buffer: Buffer.from(base64, "base64") }
}

export async function picturePixels(page) {
  return page.evaluate(() => {
    const canvas = document.querySelector('.page[data-page="1"] .page-pictures')
    if (!canvas?.width) return { red: 0, blue: 0, count: 0 }
    const copy = document.createElement("canvas")
    copy.width = canvas.width; copy.height = canvas.height
    const ctx = copy.getContext("2d", { willReadFrequently: true })
    ctx.drawImage(canvas, 0, 0)
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height)
    let red = 0, blue = 0, count = 0
    let minX = canvas.width, maxX = 0, minY = canvas.height, maxY = 0
    for (let i = 0; i < data.length; i += 4) {
      if (!data[i + 3]) continue
      count++
      if (data[i] > 180 && data[i + 1] < 80 && data[i + 2] < 80) red++
      if (data[i + 2] > 180 && data[i] < 80 && data[i + 1] < 80) blue++
      const x = (i / 4) % canvas.width, y = Math.floor(i / 4 / canvas.width)
      minX = Math.min(minX, x); maxX = Math.max(maxX, x)
      minY = Math.min(minY, y); maxY = Math.max(maxY, y)
    }
    return { red, blue, count, x: minX / canvas.width, y: minY / canvas.height, w: (maxX - minX + 1) / canvas.width, h: (maxY - minY + 1) / canvas.height }
  })
}

export async function waitPictures(page, count) {
  await page.waitForFunction((count) => (document.querySelector('.page[data-page="1"]')?.dataset.items?.split(",").filter((v) => v === "pic").length ?? 0) === count, count, { timeout: 15000 })
  await page.waitForFunction(() => {
    const canvas = document.querySelector('.page[data-page="1"] .page-pictures')
    if (!canvas?.width) return false
    const copy = document.createElement("canvas")
    copy.width = canvas.width; copy.height = canvas.height
    const ctx = copy.getContext("2d", { willReadFrequently: true })
    ctx.drawImage(canvas, 0, 0)
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data
    for (let i = 0; i < pixels.length; i += 4) if (pixels[i] > 180 && pixels[i + 1] < 80 && pixels[i + 2] < 80) return true
    return false
  }, null, { timeout: 15000 })
}

export async function dragHandle(page, selector, dx, dy) {
  const box = await page.locator(selector).boundingBox()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2 + dx, box.y + box.height / 2 + dy, { steps: 8 })
  await page.mouse.up()
  await page.waitForTimeout(120)
}

export async function cropRight(page, fraction = 0.5, beforeDone) {
  await page.click('[data-action="lasso-crop"]')
  await page.waitForSelector('.picture-crop:not([hidden])')
  const box = await page.locator('.crop-full').boundingBox()
  await dragHandle(page, '.crop-edge[data-edge="2"]', -box.width * fraction, 0)
  if (beforeDone) await beforeDone()
  await page.click('[data-action="crop-done"]')
  await page.waitForTimeout(150)
}

export async function renderPictureExport(bytes, file) {
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes), verbosity: 0 })
  try {
    const doc = await task.promise
    const page = await doc.getPage(1)
    const viewport = page.getViewport({ scale: 1 })
    const { createCanvas } = canvasRequire("@napi-rs/canvas")
    const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height))
    const ctx = canvas.getContext("2d")
    await page.render({ canvasContext: ctx, viewport }).promise
    writeFileSync(file, canvas.toBuffer("image/png"))
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data
    let red = 0, blue = 0
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i] > 180 && pixels[i + 1] < 80 && pixels[i + 2] < 80) red++
      if (pixels[i + 2] > 180 && pixels[i] < 80 && pixels[i + 1] < 80) blue++
    }
    return { red, blue }
  } finally { await task.destroy() }
}

export async function checkPicture(name, page, shot, kit) {
  const { expect } = kit
  const [id] = await openToolPdf(name, page, kit, "pictures", ["Picture test"])
  const png = await makePicture(page)
  await page.click('[data-action="picture"]')
  await page.setInputFiles('input[data-action="picture-file"]', png)
  await waitPictures(page, 1)
  const first = await picturePixels(page)
  expect(first.red > 100 && first.blue > 100 && first.w <= 0.501 && Math.abs(first.x + first.w / 2 - 0.5) < 0.01, `${name}: P1a Picture inserts visible pixels at the page center, within half its width`, JSON.stringify(first))
  await shot(page, "picture-inserted")
  await page.reload()
  await page.waitForSelector('.page[data-rendered="1"]')
  await waitPictures(page, 1)
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null)
  await kit.withServerOff(async () => {
    await page.reload({ waitUntil: "domcontentloaded" })
    await page.waitForSelector('.page[data-rendered="1"]', { timeout: 20000 })
    await waitPictures(page, 1)
    expect((await picturePixels(page)).red > 100, `${name}: P1b the picture survives reload with the server stopped`)
  })
  const jpeg = await makePicture(page, "image/jpeg", 4000, 1000)
  await page.evaluate(({ buffer, type, name }) => {
    const file = new File([Uint8Array.from(atob(buffer), (c) => c.charCodeAt(0))], name, { type })
    const data = new DataTransfer()
    data.items.add(file)
    const rect = document.querySelector('.page[data-page="1"]').getBoundingClientRect()
    document.querySelector(".scroller").dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: data, clientX: rect.left + rect.width * 0.2, clientY: rect.top + rect.height * 0.25 }))
  }, { buffer: jpeg.buffer.toString("base64"), type: jpeg.mimeType, name: jpeg.name })
  await waitPictures(page, 2)
  const stored = await page.evaluate(async () => {
    const db = await new Promise((resolve) => { const r = indexedDB.open("x-pdf-files"); r.onsuccess = () => resolve(r.result) })
    const values = await new Promise((resolve) => { const r = db.transaction("pdfs").objectStore("pdfs").getAll(); r.onsuccess = () => resolve(r.result) })
    db.close()
    const facts = []
    for (const bytes of values) {
      if (![0x89, 0xff].includes(bytes[0])) continue
      const url = URL.createObjectURL(new Blob([bytes]))
      const image = new Image(); image.src = url; await image.decode()
      facts.push({ w: image.naturalWidth, h: image.naturalHeight, first: bytes[0] })
      URL.revokeObjectURL(url)
    }
    return facts
  })
  await page.evaluate(({ base64 }) => {
    const data = new DataTransfer()
    data.items.add(new File([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], "paste.png", { type: "image/png" }))
    window.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: data }))
  }, { base64: png.buffer.toString("base64") })
  await waitPictures(page, 3)
  expect(stored.some((p) => p.w === 2048 && p.h === 512 && p.first === 0xff) && stored.some((p) => p.first === 0x89), `${name}: P2 drag and paste insert pictures, transparency stays PNG, and the large JPEG shrinks`, JSON.stringify(stored))
  await page.click('[data-action="undo"]')
  await page.click('[data-action="undo"]')
  await waitPictures(page, 1)
  await page.click('[data-tool="lasso"]')
  await pathPage(page, id, [[0.2, 0.3], [0.8, 0.3], [0.8, 0.7], [0.2, 0.7], [0.2, 0.31]], 301)
  const old = await page.locator('.lasso-box').boundingBox()
  await pathPage(page, id, [[0.5, 0.5], [0.55, 0.55]], 302)
  const moved = await page.locator('.lasso-box').boundingBox()
  await page.click('[data-action="undo"]')
  const restored = await page.locator('.lasso-box').boundingBox()
  await dragHandle(page, '.lasso-handle[data-corner="se"]', 40, 20)
  const sized = await page.locator('.lasso-box').boundingBox()
  await page.click('[data-action="undo"]')
  await page.click('[data-action="lasso-duplicate"]')
  await waitPictures(page, 2)
  await page.click('[data-action="undo"]')
  await waitPictures(page, 1)
  await tapPage(page, id, [0.5, 0.5], 307)
  await page.click('[data-action="lasso-delete"]')
  expect(await pageItems(page, id) === "", `${name}: P3a Delete removes the selected picture`)
  await page.click('[data-action="undo"]')
  await waitPictures(page, 1)
  await tapPage(page, id, [0.5, 0.5], 303)
  expect(moved.x > old.x + 10 && Math.abs(restored.x - old.x) < 2 && sized.width > old.width + 10 && Math.abs(sized.width / sized.height - old.width / old.height) < 0.05, `${name}: P3b move, shape-preserving resize, Duplicate and Delete each have one Undo`, JSON.stringify({ old, moved, restored, sized }))
  await shot(page, "picture-lasso")
  await cropRight(page, 0.5, () => shot(page, "picture-crop"))
  const cropped = await picturePixels(page)
  await page.click('[data-action="lasso-crop"]')
  const full = await page.locator('.crop-full').boundingBox()
  await dragHandle(page, '.crop-edge[data-edge="2"]', full.width / 2, 0)
  await page.click('[data-action="crop-done"]')
  await waitPictures(page, 1)
  const widened = await picturePixels(page)
  await page.click('[data-action="undo"]')
  const undone = await picturePixels(page)
  expect(cropped.w < first.w * 0.6 && cropped.blue < 100 && widened.w > first.w * 0.95 && undone.w < first.w * 0.6, `${name}: P4 crop shrinks the visible area, a later crop widens it, and one Undo restores the crop`, JSON.stringify({ cropped, widened, undone }))
  await page.click('[data-action="lasso-crop"]')
  await page.keyboard.press("Escape")
  expect(await page.locator('.picture-crop').isHidden(), `${name}: P4b Esc cancels the crop frame`)
  await page.click('[data-tool="pen"]')
  await pathPage(page, id, [[0.28, 0.49], [0.46, 0.49]], 304)
  await page.click('[data-tool="highlighter"]')
  await pathPage(page, id, [[0.28, 0.52], [0.46, 0.52]], 305)
  const order = await page.evaluate(() => {
    const el = document.querySelector('.page[data-page="1"]')
    const nodes = [...el.children]
    const pic = el.querySelector('.page-pictures'), hl = el.querySelector('.page-hl'), pen = el.querySelector('.page-ink')
    return { ordered: nodes.indexOf(pic) < nodes.indexOf(hl) && nodes.indexOf(hl) < nodes.indexOf(pen), multiply: getComputedStyle(hl).mixBlendMode === "multiply" }
  })
  expect(order.ordered && order.multiply && await kit.strokesOf(page, id) === 2, `${name}: P5 pen stays above pictures and highlighter uses multiply`, JSON.stringify(order))
  await page.evaluate(() => { navigator.canShare = () => false })
  await page.click('[data-action="tool-panel"]')
  const exported = await exportedFacts(page, path.join(kit.logDir, `editor-${name}-picture-export.pdf`), () => page.click('[data-action="export"]'))
  const rendered = await renderPictureExport(exported.bytes, path.join(kit.logDir, `editor-${name}-picture-export-page-1.png`))
  expect(rendered.red > 100 && rendered.blue < rendered.red * 0.05, `${name}: P6 the rendered Export contains the cropped picture`, JSON.stringify(rendered))
  await page.click('[data-action="tool-panel"]')
  await page.click('[data-tool="lasso"]')
  await pathPage(page, id, [[0.2, 0.3], [0.8, 0.3], [0.8, 0.7], [0.2, 0.7], [0.2, 0.31]], 306)
  await page.evaluate(() => {
    window.xPdfHost = { copyImage: async (bytes) => {
      const image = new Image(), url = URL.createObjectURL(new Blob([bytes], { type: "image/png" })); image.src = url; await image.decode()
      const c = document.createElement("canvas"); c.width = image.naturalWidth; c.height = image.naturalHeight
      const ctx = c.getContext("2d"); ctx.drawImage(image, 0, 0)
      const p = ctx.getImageData(0, 0, c.width, c.height).data
      window.pictureShotRed = 0
      for (let i = 0; i < p.length; i += 4) if (p[i] > 180 && p[i + 1] < 80 && p[i + 2] < 80) window.pictureShotRed++
      URL.revokeObjectURL(url)
    } }
  })
  await page.click('[data-action="lasso-screenshot"]')
  await page.waitForFunction(() => window.pictureShotRed > 100)
  expect(await page.evaluate(() => window.pictureShotRed > 100), `${name}: P7 lasso Screenshot includes the picture pixels without using the real clipboard`)
  await page.evaluate(() => { delete window.xPdfHost })
  await page.click('[data-action="lock"]')
  const locked = await page.locator('[data-action="picture"]').isHidden()
  await page.evaluate(({ base64 }) => {
    const dt = new DataTransfer(); dt.items.add(new File([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], "lock.png", { type: "image/png" }))
    window.dispatchEvent(new ClipboardEvent("paste", { cancelable: true, clipboardData: dt }))
    const r = document.querySelector('.page[data-page="1"]').getBoundingClientRect()
    document.querySelector('.scroller').dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: dt, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }))
  }, { base64: png.buffer.toString("base64") })
  await page.waitForTimeout(300)
  expect(locked && await pageItems(page, id) === "pic", `${name}: P8a Lock hides Picture and blocks paste and drop`)
  await page.click('[data-action="lock"]')
  await page.click('[data-action="settings"]:visible')
  await page.click('.settings-tab[data-section="toolbar"]')
  await page.uncheck('input[data-button="picture"]')
  await page.click('[data-action="close-settings"]')
  const hidden = await page.locator('[data-action="picture"]').isHidden()
  await page.click('[data-action="settings"]:visible')
  await page.click('.settings-tab[data-section="toolbar"]')
  await page.check('input[data-button="picture"]')
  await page.click('[data-action="close-settings"]')
  expect(hidden && await page.locator('[data-action="picture"]').isVisible(), `${name}: P8b Settings, Toolbar hides and shows Picture`)
  await page.click('[data-tool="pen"]')
  const rows = []
  for (const width of [1180, 1200, 768]) {
    await page.setViewportSize({ width, height: 1024 })
    await page.waitForTimeout(200)
    rows.push(await kit.toolbarRows(page))
  }
  expect(rows[0] === 1 && rows[1] === 1 && rows[2] <= 2, `${name}: P8c Picture keeps the existing toolbar row limits and 44 px buttons`, rows.join(","))
  await page.setViewportSize({ width: 820, height: 1180 })
  await page.setInputFiles('input[data-action="picture-file"]', { name: "broken.png", mimeType: "image/png", buffer: Buffer.from("not an image") })
  await page.waitForFunction(() => document.body.textContent.includes("This picture could not be read."))
  expect(await pageItems(page, id) === "pic", `${name}: P9 an unreadable picture shows the plain message and changes no item`)
}
