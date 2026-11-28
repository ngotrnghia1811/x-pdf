import { createHash } from "node:crypto"
import { createRequire } from "node:module"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { deflateSync } from "node:zlib"
import { openApp, sleep, until } from "./check-editor-diagrams.mjs"

// The figure steps of unit 4.14 (Q-A 2:16.2, 2:16.3, 2:16.4). `X_PDF_CHECK_ONLY=figures` runs them alone.
// A figure is a PNG of the figure folder of a Mac. It shows on every device, and the Mac with the folder
// writes "<name> (ink).png" about 5 seconds after the last ink change.
//
// WHY a fake disk here: this part checks the page. The real files, the real rename and the real
// Electron app are in scripts/check-desktop-figures.mjs. The page gets a fake Mac host (the fake host
// of the browser, window.xPdfHost) that reads a disk in memory. The disk never deletes a copy, because
// the host has no call that deletes (host-api.ts).
// - FIG1 and FIG2: the Figures part, its folder rows, the 7 color tags.
// - FIG3: the Settings lines and a Mac with the setting empty.
// - FIG4: a figure with no ink gets no copy.
// - FIG5: the page has the pixel size of the PNG, and the page tools are off.
// - FIG6 to FIG9: a pen stroke on a device with no folder reaches the Mac, the copy comes 5 s after the
//   last ink change, Export writes at once, all ink erased writes the plain picture.
// - FIG10: a changed original keeps the ink at the same pixel place from the top left.
// - FIG11: a deleted original goes to the Trash with its ink and the copy stays.
// - FIG12 and FIG13: the originals stay as they are, the Mac with the empty setting wrote nothing, no
//   page error. The last step empties the Trash, so a second browser starts clean.

const SIZE = { width: 1024, height: 736 }
const PROBE = `window.__xPdfTest = { ...(window.__xPdfTest ?? {}), libraryProbe: true }`
const BASE_COLORS = { hero: [200, 220, 255], wide: [255, 230, 200], a: [220, 255, 220], b: [255, 220, 240], c: [230, 230, 230] }
const CHANGED_COLOR = [190, 240, 200]
const TAGS = ["red", "orange", "yellow", "green", "blue", "purple", "gray"]

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const { PDFDocument } = createRequire(path.join(root, "packages", "editor", "package.json"))("@cantoo/pdf-lib")

// ---- PNG files made here --------------------------------------------------------------

const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
const crc32 = (bytes) => {
  let c = 0xffffffff
  for (const byte of bytes) c = CRC[(c ^ byte) & 255] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
const chunk = (type, data) => {
  const out = Buffer.alloc(12 + data.length)
  out.writeUInt32BE(data.length, 0)
  out.write(type, 4, "ascii")
  data.copy(out, 8)
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length)
  return out
}
// A PNG with one flat color. A red square marks the top left corner, or a blue square the bottom right
// one, so a step can see where the top left of the picture is.
function makePng(width, height, color, corner = "top-left") {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  header[9] = 6
  const stride = width * 4 + 1
  const rows = Buffer.alloc(stride * height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const topLeft = corner === "top-left" && x < 12 && y < 12
      const bottomRight = corner === "bottom-right" && x >= width - 12 && y >= height - 12
      const [r, g, b] = topLeft ? [220, 40, 40] : bottomRight ? [30, 60, 200] : color
      const at = y * stride + 1 + x * 4
      rows[at] = r
      rows[at + 1] = g
      rows[at + 2] = b
      rows[at + 3] = 255
    }
  }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))])
}
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex")
const sizeOf = (png) => ({ width: png.readUInt32BE(16), height: png.readUInt32BE(20) })

// ---- The fake disk of one Mac ---------------------------------------------------------

function makeDisk(folder, files) {
  const disk = {
    folder,
    root: `/fake/${folder}`,
    files: new Map(files),
    copies: new Map(),
    writes: [],
    scans: 0,
    reads: 0,
  }
  disk.scan = () => {
    disk.scans += 1
    const list = [...disk.files].map(([relative, png]) => ({ path: `${folder}/${relative}`, size: png.length, sha256: sha(png), ...sizeOf(png) }))
    return JSON.stringify({ ok: true, root: disk.root, files: list, skipped: [] })
  }
  disk.read = (figurePath) => {
    disk.reads += 1
    const png = disk.files.get(figurePath.slice(folder.length + 1))
    if (!png) throw new Error(`No figure ${figurePath}`)
    return png.toString("base64")
  }
  disk.write = (figurePath, base64) => {
    const copy = figurePath.replace(/\.png$/i, " (ink).png")
    const bytes = Buffer.from(base64, "base64")
    disk.writes.push({ at: Date.now(), figure: figurePath, copy, bytes })
    disk.copies.set(copy, bytes)
    return copy
  }
  disk.hashes = () => JSON.stringify([...disk.files].map(([relative, png]) => [relative, sha(png)]).sort())
  return disk
}

// The fake Mac host of a page. WHY: window.xPdfHost makes the page act as the Mac app.
const fakeHost = (settings) => `(() => {
  let settings = ${JSON.stringify(settings)}
  const listeners = { state: [], figure: [] }
  const snapshot = () => ({ settings: { ...settings }, hub: { running: false, error: null, ipadAddress: null } })
  const bytesOf = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0))
  const textOf = (bytes) => { let text = ""; for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(text) }
  window.__figFire = () => listeners.figure.forEach((listener) => listener())
  window.xPdfHost = {
    config: async () => ({ hubHttp: location.origin, hubWs: (location.protocol === "https:" ? "wss" : "ws") + "://" + location.host + "/sync" }),
    state: async () => snapshot(),
    setSettings: async (change) => { settings = { ...settings, ...change }; listeners.state.forEach((listener) => listener(snapshot())); return snapshot() },
    onState: (listener) => { listeners.state.push(listener) },
    onCommand: () => {},
    onFolderChange: () => {},
    chooseFolder: async () => null,
    scanFolder: async () => ({ ok: false, error: "No PDF folder in this check." }),
    applyFolder: async () => ({ errors: [] }),
    readFolderFile: async () => new Uint8Array(),
    writeInkCopy: async (pdfPath) => pdfPath,
    chooseFigureFolder: async () => null,
    scanFigures: async () => JSON.parse(await window.__figScan()),
    readFigureFile: async (figurePath) => bytesOf(await window.__figRead(figurePath)),
    writeFigureCopy: async (figurePath, bytes) => window.__figWrite(figurePath, textOf(bytes)),
    onFigureChange: (listener) => { listeners.figure.push(listener) },
    showInFinder: async () => {},
    setWindowColor: async () => {},
    copyImage: async () => {},
    copyText: async () => {},
  }
})()`

// The pixels of a PNG, read in the page: the size, the pixels at the points, and the darkest sum of
// red, green and blue within 3 pixels of each point.
const readPng = (page, png, points) =>
  page.evaluate(
    async ({ text, points }) => {
      const bytes = Uint8Array.from(atob(text), (c) => c.charCodeAt(0))
      const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }))
      const canvas = document.createElement("canvas")
      canvas.width = bitmap.width
      canvas.height = bitmap.height
      const context = canvas.getContext("2d", { willReadFrequently: true })
      context.drawImage(bitmap, 0, 0)
      const data = context.getImageData(0, 0, canvas.width, canvas.height).data
      const at = (x, y) => [data[(y * canvas.width + x) * 4], data[(y * canvas.width + x) * 4 + 1], data[(y * canvas.width + x) * 4 + 2], data[(y * canvas.width + x) * 4 + 3]]
      const darkest = ([x, y]) => {
        let best = 765
        for (let dy = -3; dy <= 3; dy++)
          for (let dx = -3; dx <= 3; dx++) {
            const px = x + dx
            const py = y + dy
            if (px < 0 || py < 0 || px >= canvas.width || py >= canvas.height) continue
            const [r, g, b] = at(px, py)
            best = Math.min(best, r + g + b)
          }
        return best
      }
      return { width: canvas.width, height: canvas.height, pixels: points.map(([x, y]) => at(x, y)), darkest: points.map(darkest) }
    },
    { text: png.toString("base64"), points },
  )

const near = (got, want, tolerance = 3) => got.length >= 3 && want.every((value, index) => Math.abs(got[index] - value) <= tolerance)
const sum = (color) => color[0] + color[1] + color[2]
const figureRow = (title) => `.row.figure[data-name="${title}"]`

export async function checkFigures(name, browser, ctx) {
  const { expect, base, hubHttp, shotFile, kit } = ctx
  const { answerAsk, dragPage, isShown, pageIds, rowMenu, strokesOf, waitPageRendered } = kit
  const problems = []
  const contexts = []
  const folder = `figs-${name}`
  const originals = new Map([
    ["hero.png", makePng(320, 180, BASE_COLORS.hero)],
    ["wide.png", makePng(400, 100, BASE_COLORS.wide)],
    ["deep/a.png", makePng(200, 120, BASE_COLORS.a)],
    ["deep/b.png", makePng(200, 120, BASE_COLORS.b)],
    ["deep/more/c.png", makePng(160, 160, BASE_COLORS.c)],
  ])
  const firstHashes = new Map([...originals].map(([relative, png]) => [relative, sha(png)]))
  const macDisk = makeDisk(folder, originals)
  const emptyDisk = makeDisk(folder, originals)
  let shotNumber = 0
  const shot = async (page, label) => {
    shotNumber += 1
    const file = shotFile(`figures-${String(shotNumber).padStart(2, "0")}-${label}`)
    await page.screenshot({ path: file })
    console.log(`      screenshot ${file}`)
  }
  // A device with a fake Mac host, or with none (like an iPad).
  const newDevice = async (label, disk, figureFolder) => {
    const context = await browser.newContext({ ignoreHTTPSErrors: true, hasTouch: true, viewport: SIZE })
    contexts.push(context)
    await context.addInitScript(kit.readPixelsScript)
    await context.addInitScript(PROBE)
    if (disk) {
      await context.exposeFunction("__figScan", () => disk.scan())
      await context.exposeFunction("__figRead", (figurePath) => disk.read(figurePath))
      await context.exposeFunction("__figWrite", (figurePath, text) => disk.write(figurePath, text))
      await context.addInitScript(fakeHost({ runHub: false, hubAddress: "", folderPath: "/fake/pdfs", keepInkCopies: false, figureFolder }))
    }
    return openApp(context, base, label, problems)
  }
  const fire = (page) => page.evaluate(() => window.__figFire())
  const rowNames = (page) => page.$$eval(".row.figure", (rows) => rows.map((row) => row.dataset.name).sort())
  const folderNames = (page) => page.$$eval(".row.figure-folder", (rows) => rows.map((row) => `${row.dataset.figureFolder}:${row.querySelector(".row-detail")?.textContent}`))
  const detailOf = (page, title) => page.textContent(`${figureRow(title)} .row-detail`)
  const idOf = (page, title) => page.getAttribute(figureRow(title), "data-figure-id")
  const tintOf = (page, title) => page.getAttribute(figureRow(title), "data-tint")
  const aspectOf = (page) => page.evaluate(() => {
    const box = document.querySelector('.page[data-page="1"]')?.getBoundingClientRect()
    return box ? box.width / box.height : 0
  })
  const hubPage = async (page, title) => {
    const id = await idOf(page, title)
    const shaOf = await page.evaluate((id) => window.__xPdfLibrary?.file(id)?.sha256 ?? null, id)
    const response = await fetch(`${hubHttp}/files/${shaOf}`)
    const doc = await PDFDocument.load(new Uint8Array(await response.arrayBuffer()))
    return { count: doc.getPageCount(), ...doc.getPage(0).getSize() }
  }
  const open = async (page, title) => {
    await page.waitForSelector(`${figureRow(title)}:not(.downloading)`, { timeout: 30_000 })
    await page.click(`${figureRow(title)} .row-main`)
    await page.waitForSelector('.page[data-page="1"]', { timeout: 20_000 })
    const [id] = await pageIds(page)
    await waitPageRendered(page, id)
    return id
  }
  const leave = async (page) => {
    await page.evaluate(() => {
      location.hash = "#/"
    })
    await page.waitForSelector(".figures", { timeout: 10_000 })
  }
  const waitWrites = (count, what, timeout = 20_000) => until(async () => macDisk.writes.length >= count, what, timeout, 100)
  const pen = (page, id, y) => dragPage(page, id, { pointerType: "pen", from: [0.25, y], to: [0.75, y], steps: 14 })

  try {
    // ---- The three devices -----------------------------------------------------------
    const a = await newDevice("A", macDisk, macDisk.root)
    await a.waitForSelector(".figures", { timeout: 30_000 })
    await until(async () => (await a.$$(".row.figure")).length === 5, "five figure rows on the Mac", 30_000)
    const rowsShownAt = Date.now()
    const b = await newDevice("B", null, "")
    const c = await newDevice("C", emptyDisk, "")
    for (const page of [b, c]) await until(async () => (await page.$$(".row.figure")).length === 5, "five figure rows through the hub", 30_000)

    // FIG1: the Figures part has one folder row for each folder and one row for each PNG.
    const wanted = ["a", "b", "c", "hero", "wide"]
    const wantedFolders = [`${folder}:5`, `${folder}/deep:3`, `${folder}/deep/more:1`]
    const shapes = []
    // WHY: a device shows "Downloading" until the bytes of the picture come from the hub.
    for (const page of [a, b, c]) await until(async () => (await detailOf(page, "hero")) === "No ink yet", "the picture of the figure is on the device", 30_000)
    for (const page of [a, b, c]) shapes.push({ rows: await rowNames(page), folders: await folderNames(page), details: await detailOf(page, "hero") })
    const copyRows = await a.$$(`.row[data-name*="(ink)"]`)
    expect(
      shapes.every((shape) => JSON.stringify(shape.rows) === JSON.stringify(wanted) && JSON.stringify(shape.folders) === JSON.stringify(wantedFolders) && shape.details === "No ink yet") && copyRows.length === 0,
      `${name}: FIG1 the Figures part shows 5 figures in 3 folder rows on the Mac, on an iPad and on a Mac with no folder, and no copy`,
      JSON.stringify({ shapes, copyRows: copyRows.length }),
    )
    await shot(a, "figures-part")

    // FIG2: the 7 color tags.
    const tagged = []
    for (const tag of TAGS) {
      await rowMenu(a, figureRow("hero"), "Color tags")
      await a.waitForSelector(`.menu [data-item="tag-${tag}"]`)
      const colors = await a.locator(".menu .menu-item").count()
      await a.click(`.menu [data-item="tag-${tag}"]`)
      await a.click(".list-title")
      await until(async () => (await tintOf(a, "hero")) === tag, `the figure takes the ${tag} tag`, 10_000)
      tagged.push({ tag, colors, dots: await a.locator(`${figureRow("hero")} .tag-dot`).count() })
      await rowMenu(a, figureRow("hero"), "Color tags")
      await a.click(`.menu [data-item="tag-${tag}"]`)
      await a.click(".list-title")
      await until(async () => (await tintOf(a, "hero")) === null, `the ${tag} tag goes away`, 10_000)
    }
    await rowMenu(a, figureRow("wide"), "Color tags")
    await a.click('.menu [data-item="tag-purple"]')
    await a.click(".list-title")
    await until(async () => (await tintOf(b, "wide")) === "purple", "the iPad shows the purple tag of the figure", 20_000)
    expect(tagged.length === 7 && tagged.every((item) => item.colors === 7 && item.dots === 1), `${name}: FIG2 each of the 7 color tags tints a figure and goes away, and a tag shows on a second device`, JSON.stringify(tagged))

    // FIG3: the Settings lines, and a Mac with the setting empty.
    const settingsLines = async (page, picture = false) => {
      await page.click('.list-bar [data-action="settings"]')
      await page.waitForSelector(".settings-dialog[open]")
      await page.click('.settings-tab[data-section="folder"]')
      await page.waitForSelector('[data-line="figure-folder-path"] .settings-value')
      const lines = {
        path: await page.textContent('[data-line="figure-folder-path"] .settings-value'),
        state: await page.textContent('[data-line="figure-folder-state"] .settings-value'),
        clear: await isShown(page, '[data-action="clear-figure-folder"]'),
        change: await isShown(page, '[data-action="change-figure-folder"]'),
      }
      if (picture) await shot(page, "settings")
      await page.click('[data-action="close-settings"]')
      return lines
    }
    await until(async () => (await settingsLines(a)).state === "Linked", "the Mac shows the figure link as linked", 20_000, 500)
    const macLines = await settingsLines(a, true)
    const emptyLines = await settingsLines(c)
    await fire(c)
    await sleep(800)
    expect(
      macLines.path === macDisk.root && macLines.state === "Linked" && macLines.clear && macLines.change && emptyLines.path === "None" && emptyLines.state === "Off" && !emptyLines.clear && emptyLines.change && emptyDisk.scans === 0 && emptyDisk.reads === 0,
      `${name}: FIG3 Settings, Folder has the Figure folder line, and a Mac with the setting empty reads and scans nothing`,
      JSON.stringify({ macLines, emptyLines, emptyScans: emptyDisk.scans, emptyReads: emptyDisk.reads }),
    )

    // FIG4: a figure with no ink gets no copy, whatever the folder link does.
    const wait = 7000 - (Date.now() - rowsShownAt)
    if (wait > 0) await sleep(wait)
    expect(macDisk.writes.length === 0, `${name}: FIG4 the Mac wrote no copy for a figure that has no ink`, `writes ${macDisk.writes.length}, scans ${macDisk.scans}, reads ${macDisk.reads}`)

    // FIG5: the page has the pixel size of the PNG. The page tools are off.
    const heroId = await idOf(a, "hero")
    const pageB = await open(b, "hero")
    const pageA = await open(a, "hero")
    const hub = await hubPage(a, "hero")
    const aspectB = await aspectOf(b)
    const aspectA = await aspectOf(a)
    const tools = {}
    for (const [key, selector] of [["add", '[data-action="add-page"]'], ["select", '[data-action="select-pages"]'], ["menu", '[data-action="page-menu"]']]) {
      await kit.ensureSide(b)
      tools[key] = { there: await b.locator(selector).count(), shown: await isShown(b, selector) }
    }
    const pagesB = await pageIds(b)
    expect(
      hub.count === 1 && hub.width === 320 && hub.height === 180 && Math.abs(aspectB - 320 / 180) < 0.01 && Math.abs(aspectA - 320 / 180) < 0.01 && pagesB.length === 1 && Object.values(tools).every((tool) => tool.there > 0 && !tool.shown),
      `${name}: FIG5 the page of a figure is one page of 320 x 180 pixels, and the Add, Select and page menu tools are off`,
      JSON.stringify({ hub, aspectB, aspectA, pages: pagesB.length, tools }),
    )
    await shot(b, "figure-open")

    // FIG6: a pen stroke on the iPad reaches the Mac through the hub.
    await pen(b, pageB, 0.5)
    await until(async () => (await strokesOf(a, pageA)) === 1, "the stroke reaches the Mac", 20_000)
    expect((await strokesOf(b, pageB)) === 1 && (await strokesOf(a, pageA)) === 1, `${name}: FIG6 a pen stroke on the iPad shows on the Mac through the hub`, `iPad ${await strokesOf(b, pageB)}, Mac ${await strokesOf(a, pageA)}`)

    // FIG7: the copy comes about 5 s after the LAST ink change, as one file of the PNG pixel size with the ink in it.
    await sleep(2000)
    await pen(b, pageB, 0.75)
    const lastInk = Date.now()
    await waitWrites(1, "the first copy", 25_000)
    const first = macDisk.writes[0]
    const delay = first.at - lastInk
    await sleep(3000)
    const firstSize = sizeOf(first.bytes)
    const firstPixels = await readPng(a, first.bytes, [[160, 90], [160, 135], [160, 45], [5, 5], [300, 170]])
    expect(
      delay >= 4500 && delay <= 10_000 && macDisk.writes.length === 1 && first.figure === `${folder}/hero.png` && first.copy === `${folder}/hero (ink).png`,
      `${name}: FIG7 the Mac writes "hero (ink).png" about 5 s after the last ink change, one write for two strokes`,
      JSON.stringify({ delay, writes: macDisk.writes.length, figure: first.figure, copy: first.copy }),
    )
    expect(
      firstSize.width === 320 && firstSize.height === 180 && firstPixels.width === 320 && firstPixels.height === 180 && firstPixels.darkest[0] < sum(BASE_COLORS.hero) - 150 && firstPixels.darkest[1] < sum(BASE_COLORS.hero) - 150 && firstPixels.darkest[2] >= sum(BASE_COLORS.hero) - 3 && near(firstPixels.pixels[3], [220, 40, 40]) && near(firstPixels.pixels[4], BASE_COLORS.hero),
      `${name}: FIG7 the copy has the pixel size of the PNG, the two strokes are in it, and the other pixels are the picture`,
      JSON.stringify({ size: firstSize, decoded: [firstPixels.width, firstPixels.height], darkest: firstPixels.darkest, corner: firstPixels.pixels[3], flat: firstPixels.pixels[4] }),
    )

    // FIG8: Export writes at once.
    if (!(await isShown(a, ".tool-panel"))) await a.click('[data-action="tool-panel"]')
    await a.waitForSelector(".tool-panel", { state: "visible" })
    const exportButton = await a.textContent('.tool-panel [data-action="export"]')
    const before = Date.now()
    await a.click('.tool-panel [data-action="export"]')
    await waitWrites(2, "the export copy", 8000)
    const exported = macDisk.writes[1]
    const note = await a.textContent(".export-note")
    expect(
      exported.at - before < 3000 && exported.copy === first.copy && sizeOf(exported.bytes).width === 320 && sizeOf(exported.bytes).height === 180 && exportButton === "Export PNG" && /hero \(ink\)\.png/.test(note ?? ""),
      `${name}: FIG8 Export writes the copy at once, in the same file name and pixel size, and tells it`,
      JSON.stringify({ ms: exported.at - before, copy: exported.copy, size: sizeOf(exported.bytes), exportButton, note }),
    )
    await a.click('[data-action="tool-panel"]')

    // FIG9: all ink erased writes the plain picture, and the copy stays.
    await b.click('[data-action="undo"]')
    await b.click('[data-action="undo"]')
    await until(async () => (await strokesOf(a, pageA)) === 0, "the ink is gone on the Mac", 20_000)
    await waitWrites(3, "the plain copy", 20_000)
    const plain = macDisk.writes[2]
    expect(sha(plain.bytes) === sha(originals.get("hero.png")) && macDisk.copies.has(`${folder}/hero (ink).png`), `${name}: FIG9 all ink erased writes the plain picture, the same bytes as the PNG, and the copy stays`, JSON.stringify({ same: sha(plain.bytes) === sha(originals.get("hero.png")), has: macDisk.copies.has(`${folder}/hero (ink).png`), writes: macDisk.writes.length }))

    // FIG10: a changed original (new bytes, new size). The ink stays at the same pixel place from the top left, with no scale.
    await pen(b, pageB, 0.5)
    await waitWrites(4, "the copy with one stroke", 25_000)
    await leave(a)
    await leave(b)
    const changed = makePng(400, 225, CHANGED_COLOR, "bottom-right")
    macDisk.files.set("hero.png", changed)
    await fire(a)
    await waitWrites(5, "the copy of the changed original", 25_000)
    const rewritten = macDisk.writes[4]
    const rewrittenPixels = await readPng(a, rewritten.bytes, [[160, 90], [200, 112], [300, 200], [395, 220], [5, 5]])
    const reopened = await open(b, "hero")
    const hubChanged = await hubPage(a, "hero")
    const aspectChanged = await aspectOf(b)
    const flat = sum(CHANGED_COLOR)
    expect(
      sizeOf(rewritten.bytes).width === 400 && sizeOf(rewritten.bytes).height === 225 && rewrittenPixels.darkest[0] < flat - 150 && rewrittenPixels.darkest[1] >= flat - 3 && near(rewrittenPixels.pixels[2], CHANGED_COLOR) && near(rewrittenPixels.pixels[3], [30, 60, 200]) && near(rewrittenPixels.pixels[4], CHANGED_COLOR),
      `${name}: FIG10 a changed original is shown and the copy is written again, with the ink at the same pixel (160, 90) and not scaled to (200, 112)`,
      JSON.stringify({ size: sizeOf(rewritten.bytes), darkest: rewrittenPixels.darkest, flat: rewrittenPixels.pixels[2], corner: rewrittenPixels.pixels[3], topLeft: rewrittenPixels.pixels[4] }),
    )
    expect(
      (await idOf(a, "hero")) === heroId && hubChanged.width === 400 && hubChanged.height === 225 && Math.abs(aspectChanged - 400 / 225) < 0.01 && (await strokesOf(b, reopened)) === 1 && (await rowNames(a)).length === 5,
      `${name}: FIG10 the figure keeps its id and its stroke, the page is 400 x 225 now, and there are still 5 figures`,
      JSON.stringify({ sameId: (await idOf(a, "hero")) === heroId, hubChanged, aspectChanged, strokes: await strokesOf(b, reopened), rows: (await rowNames(a)).length }),
    )
    await shot(b, "figure-changed")
    await leave(b)

    // FIG11: a deleted original. The figure goes to the Trash with its ink. The copy stays.
    const writesBefore = macDisk.writes.length
    macDisk.files.delete("hero.png")
    await fire(a)
    await until(async () => (await rowNames(b)).length === 4, "the iPad drops the deleted figure", 20_000)
    await a.click('[data-action="trash"]')
    await a.waitForSelector('.row.trashed[data-name="hero"]', { timeout: 10_000 })
    const inTrash = (await a.$$('.row.trashed[data-name="hero"]')).length
    await a.click('.row.trashed[data-name="hero"] [data-action="restore"]')
    await a.waitForSelector(figureRow("hero"), { timeout: 10_000 })
    // WHY a new scan: the PNG is still gone. A figure that a person restored must not go to the Trash again at each scan.
    await fire(a)
    await sleep(1500)
    const restoredId = await idOf(a, "hero")
    const stays = (await a.$$(figureRow("hero"))).length === 1 && (await a.$$('.row.trashed[data-name="hero"]')).length === 0
    const restoredPage = await open(a, "hero")
    const restoredStrokes = await strokesOf(a, restoredPage)
    await leave(a)
    expect(
      inTrash === 1 && stays && restoredId === heroId && restoredStrokes === 1 && macDisk.copies.has(`${folder}/hero (ink).png`) && macDisk.writes.length >= writesBefore && (await rowNames(a)).length === 5,
      `${name}: FIG11 a deleted original moves the figure to the Trash with its ink, Restore brings it back with the stroke and a new scan does not trash it again, and the copy stays`,
      JSON.stringify({ inTrash, stays, sameId: restoredId === heroId, restoredStrokes, copyStays: macDisk.copies.has(`${folder}/hero (ink).png`), writesBefore, writesAfter: macDisk.writes.length }),
    )
    // The PNG comes back. The figure shows again with its ink and it can go to the Trash again.
    macDisk.files.set("hero.png", changed)
    await fire(a)
    await until(async () => (await a.evaluate((id) => window.__xPdfLibrary?.file(id)?.figureGone ?? null, heroId)) === null, "the returned PNG clears the gone mark", 20_000)

    // FIG12: the originals are as they were, the Mac with the empty setting wrote nothing, no page error.
    const unchanged = [...firstHashes].filter(([relative]) => relative !== "hero.png").every(([relative, hash]) => sha(macDisk.files.get(relative)) === hash)
    expect(unchanged && emptyDisk.writes.length === 0 && emptyDisk.scans === 0 && emptyDisk.reads === 0, `${name}: FIG12 the other PNG files are the same bytes, and the Mac with the setting empty scanned, read and wrote nothing`, JSON.stringify({ unchanged, emptyWrites: emptyDisk.writes.length, emptyScans: emptyDisk.scans, emptyReads: emptyDisk.reads, copies: [...macDisk.copies.keys()] }))
    expect(problems.length === 0, `${name}: FIG12 no page error or console error in the three devices`, JSON.stringify(problems.slice(0, 4)))

    // FIG13: the folder is empty. Every figure goes to the Trash. The last step empties it, so a second browser starts clean.
    const copiesBefore = macDisk.copies.size
    const deletesSeen = macDisk.writes.length
    macDisk.files.clear()
    await fire(a)
    await until(async () => (await a.$$(".figures")).length === 0, "the Figures part is gone when the folder is empty", 20_000)
    await until(async () => (await a.$$(".row.trashed")).length === 5, "the five figures are in the Trash", 20_000)
    await shot(a, "figures-trash")
    await a.click('[data-action="empty-trash"]')
    await answerAsk(a)
    await until(async () => (await a.$$(".row.trashed")).length === 0, "the Trash is empty", 20_000)
    expect(macDisk.copies.size === copiesBefore && macDisk.writes.length === deletesSeen, `${name}: FIG13 an empty folder moves all 5 figures to the Trash, Empty Trash deletes them, and no copy on the disk is touched`, JSON.stringify({ copies: macDisk.copies.size, writes: macDisk.writes.length }))
  } finally {
    for (const context of contexts) await context.close()
  }
}
