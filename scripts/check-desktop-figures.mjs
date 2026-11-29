import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, watch, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { diffPng, near, readPng, sha, sizeOf, sum } from "./check-figures-pixels.mjs"

// The figure steps of the Mac app check (unit 4.14, Q-A 2:16.2, 2:16.3, 2:16.4).
// `X_PDF_CHECK_ONLY=figures` runs them alone. Mac A has the figure folder and the hub. Mac B is a client
// with the setting empty. Both are real Electron apps with the real IPC and the real disk.
//
// WHY a copy: the real folder ~/Documents/x-editor/blog-figures is only read. The check copies it into the
// temp folder of the run (cp -R) and works on the copy. FIG D16 hashes the real folder before and after.
// - FIG D1 to FIG D3: the Figures part, the 7 color tags, the Settings lines.
// - FIG D4 and FIG D5: no copy for a figure with no ink, the page has the PNG size and the page tools are off.
// - FIG D6 to FIG D9: a stroke on B, the copy 5 s after the last ink change, Export, all ink erased.
// - FIG D10 to FIG D13: the originals stay, a changed original, a deleted original, the rename of a copy.
// - FIG D14 and FIG D15: the setting empty on A and on B, the files that x-pdf must leave alone.
// - FIG D16: the real folder is the same.

const REAL = path.join(os.homedir(), "Documents", "x-editor", "blog-figures")
const TEMP_NAME = /^\.x-pdf-[0-9a-f]{12}\.tmp$/
const COPY_SUFFIX = / \(ink\)\.png$/i
const HERO = "oloop-01-hero-panel"
const OTHER = "oloop-02-method"
const TAGS = ["red", "orange", "yellow", "green", "blue", "purple", "gray"]
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// Every file and folder of a tree: "dir/" for a folder, "path" with the SHA-256 for a file. Hidden files too.
function snapshot(top) {
  const out = new Map()
  const walk = (dir, prefix) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name
      if (entry.isDirectory()) {
        out.set(`${relative}/`, "dir")
        walk(path.join(dir, entry.name), relative)
      } else if (entry.isFile()) out.set(relative, sha(readFileSync(path.join(dir, entry.name))))
      else out.set(relative, "other")
    }
  }
  walk(top, "")
  return out
}

// The names under a folder, with no hash. WHY: the app data of a Mac has many files that change while it runs.
function listNames(top) {
  const out = []
  const walk = (dir, prefix) => {
    let entries = []
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name
      out.push(relative)
      if (entry.isDirectory()) walk(path.join(dir, entry.name), relative)
    }
  }
  walk(top, "")
  return out
}

function changes(before, after) {
  const added = [...after.keys()].filter((key) => !before.has(key)).sort()
  const removed = [...before.keys()].filter((key) => !after.has(key)).sort()
  const changed = [...before.keys()].filter((key) => after.has(key) && after.get(key) !== before.get(key)).sort()
  return { added, removed, changed }
}

// The PNG files of a snapshot that are figures: not a copy, and no hidden part in the path.
const figurePaths = (shot) => [...shot.keys()].filter((key) => /\.png$/i.test(key) && !COPY_SUFFIX.test(key) && !key.split("/").some((part) => part.startsWith(".")))

// "folder:count" for every folder that holds a figure, the count includes the folders below.
function folderLines(top, relatives) {
  const counts = new Map()
  for (const relative of relatives) {
    const parts = [top, ...relative.split("/")]
    for (let i = 1; i < parts.length; i++) counts.set(parts.slice(0, i).join("/"), (counts.get(parts.slice(0, i).join("/")) ?? 0) + 1)
  }
  return [...counts].map(([key, count]) => `${key}:${count}`).sort()
}

// The copy of the real figure folder for Mac A, with the files that x-pdf must leave alone.
// It must run before the app A starts, because the folder goes into the settings of A.
export function prepareDesktopFigures(base) {
  if (!existsSync(REAL)) throw new Error(`The figures check needs the folder ${REAL}. It copies it and never writes into it.`)
  const realBefore = snapshot(REAL)
  const parent = path.join(base, "figures-mac")
  const root = path.join(parent, "blog-figures")
  mkdirSync(parent, { recursive: true })
  cpSync(REAL, root, { recursive: true })
  for (const name of [HERO, OTHER, "oloop-03-xloop-qpcr", "oloop-04-real-vs-hypothesized"]) {
    if (!existsSync(path.join(root, `${name}.png`))) throw new Error(`The figures check needs ${name}.png in ${REAL}.`)
  }
  mkdirSync(path.join(root, "extra", "sub"), { recursive: true })
  copyFileSync(path.join(root, `${OTHER}.png`), path.join(root, "extra", "sub", "nested.png"))
  // A copy with no original, a hidden picture and a text file. x-pdf must not list or touch them.
  copyFileSync(path.join(root, "oloop-03-xloop-qpcr.png"), path.join(root, "stray (ink).png"))
  copyFileSync(path.join(root, "oloop-04-real-vs-hypothesized.png"), path.join(root, ".hidden-figure.png"))
  writeFileSync(path.join(root, "notes.txt"), "not a picture")
  const before = snapshot(root)
  const relatives = figurePaths(before)
  return { real: REAL, realBefore, root, before, relatives, titles: relatives.map((relative) => path.basename(relative, ".png")).sort() }
}

// A watcher for the copy of one figure. It reads the folder every 10 ms. It keeps the inode of the
// copy, and the hidden temp files that it sees. The events of the folder show a temp file that is
// there for less than 10 ms.
function watchCopy(top, copy) {
  const polls = []
  const events = []
  const watcher = watch(top, { recursive: true }, (type, name) => events.push({ at: Date.now(), type, name: String(name ?? "") }))
  const timer = setInterval(() => {
    let info = null
    let temps = []
    try {
      info = statSync(copy)
    } catch {}
    try {
      temps = readdirSync(top).filter((name) => TEMP_NAME.test(name))
    } catch {}
    polls.push({ at: Date.now(), ino: info?.ino ?? null, mtimeMs: info?.mtimeMs ?? null, temps })
  }, 10)
  return {
    polls,
    events,
    stop() {
      clearInterval(timer)
      watcher.close()
    },
  }
}

export async function checkDesktopFigures(A, B, kit, fig) {
  const { expect, until, shot, rowMenu, openSettings, closeSettings, settingsText, stroke, strokeCount, waitStrokes, pdfLib, logDir } = kit
  const a = A.page
  const b = B.page
  const root = fig.root
  const heroFile = path.join(root, `${HERO}.png`)
  const heroCopy = path.join(root, `${HERO} (ink).png`)
  const otherCopy = path.join(root, `${OTHER} (ink).png`)
  const originalHero = readFileSync(heroFile)
  const heroSha = sha(originalHero)
  const heroSize = sizeOf(originalHero)
  const bandOf = (fraction) => [Math.round(fraction * heroSize.height) - 4, Math.round(fraction * heroSize.height) + 4]
  const row = (title) => `.row.figure[data-name="${title}"]`
  const names = (page) => page.$$eval(".row.figure", (rows) => rows.map((item) => item.dataset.name).sort())
  const folders = (page) => page.$$eval(".row.figure-folder", (rows) => rows.map((item) => `${item.dataset.figureFolder}:${item.querySelector(".row-detail")?.textContent}`).sort())
  const idOf = (page, title) => page.getAttribute(row(title), "data-figure-id")
  const tintOf = (page, title) => page.getAttribute(row(title), "data-tint")
  const shown = (page, selector) => page.evaluate((s) => { const node = document.querySelector(s); return !!node && node.getClientRects().length > 0 }, selector)
  const aspectOf = (page) => page.evaluate(() => { const box = document.querySelector('.page[data-page="1"]')?.getBoundingClientRect(); return box ? box.width / box.height : 0 })
  const open = async (page, title) => {
    await page.waitForSelector(`${row(title)}:not(.downloading)`, { timeout: 120_000 })
    await page.click(`${row(title)} .row-main`)
    await page.waitForSelector('.page[data-page="1"][data-rendered="1"]', { timeout: 60_000 })
    await sleep(500)
  }
  const leave = async (page) => {
    if (await page.locator(".pdf-view").count()) await page.click('[data-action="back"]')
    await page.waitForSelector(".figures", { timeout: 15_000 })
  }
  const ensureSide = async (page) => {
    if (!(await shown(page, ".side-panel"))) await page.click('[data-action="side-panel"]')
    await page.waitForSelector(".side-panel", { state: "visible" })
    await page.click('.tab-button[data-tab="pages"]')
    await page.waitForSelector(".pages-tab .thumb-item")
  }
  const pageTools = async (page) => {
    const out = {}
    for (const [key, selector] of [["add", '[data-action="add-page"]'], ["select", '[data-action="select-pages"]'], ["menu", '[data-action="page-menu"]']]) {
      await ensureSide(page)
      out[key] = { there: await page.locator(selector).count(), shown: await shown(page, selector) }
    }
    await page.click('[data-action="side-panel"]')
    await sleep(700)
    return out
  }
  const hubPdfs = async () => {
    const dir = path.join(A.hubData, "files")
    const out = []
    for (const name of readdirSync(dir).filter((item) => item.endsWith(".pdf"))) {
      const doc = await pdfLib.PDFDocument.load(readFileSync(path.join(dir, name)))
      out.push({ sha: name.slice(0, -4), pages: doc.getPageCount(), ...doc.getPage(0).getSize() })
    }
    return out
  }
  const watcher = watchCopy(root, heroCopy)
  const firstSeen = () => watcher.polls.find((poll) => poll.ino !== null)
  const inodeAt = (time) => [...watcher.polls].reverse().find((poll) => poll.at <= time)?.ino ?? null

  try {
    // ---- FIG D1: the Figures part, on both Macs ----------------------------------------
    const wanted = fig.titles
    const wantedFolders = folderLines("blog-figures", fig.relatives)
    await a.waitForSelector(".figures", { timeout: 120_000 })
    await until(async () => (await names(a)).length === wanted.length, 180_000)
    await until(async () => (await names(b)).length === wanted.length, 180_000)
    const rowsAt = Date.now()
    const seen = { a: await names(a), b: await names(b), foldersA: await folders(a), foldersB: await folders(b) }
    expect(
      JSON.stringify(seen.a) === JSON.stringify(wanted) && JSON.stringify(seen.b) === JSON.stringify(wanted) && JSON.stringify(seen.foldersA) === JSON.stringify(wantedFolders) && JSON.stringify(seen.foldersB) === JSON.stringify(wantedFolders),
      `FIG D1 the Figures part of both Macs shows the ${wanted.length} PNG figures in ${wantedFolders.length} folder rows, and no copy, hidden file, .pptx or script`,
      JSON.stringify({ wantedFolders, a: seen.a.length, b: seen.b.length, foldersA: seen.foldersA, foldersB: seen.foldersB }),
    )
    await shot(a, "A-figures-part")

    // ---- FIG D2: the 7 color tags ------------------------------------------------------
    const tagged = []
    for (const tag of TAGS) {
      await rowMenu(a, row(HERO), "Color tags")
      await a.waitForSelector(`.menu [data-item="tag-${tag}"]`)
      const colors = await a.locator(".menu .menu-item").count()
      await a.click(`.menu [data-item="tag-${tag}"]`)
      await a.click(".list-title")
      await until(async () => (await tintOf(a, HERO)) === tag, 10_000)
      tagged.push({ tag, colors, tint: await tintOf(a, HERO), dots: await a.locator(`${row(HERO)} .tag-dot`).count() })
      await rowMenu(a, row(HERO), "Color tags")
      await a.click(`.menu [data-item="tag-${tag}"]`)
      await a.click(".list-title")
      await until(async () => (await tintOf(a, HERO)) === null, 10_000)
    }
    await rowMenu(a, row(OTHER), "Color tags")
    await a.click('.menu [data-item="tag-purple"]')
    await a.click(".list-title")
    const onB = await until(async () => (await tintOf(b, OTHER)) === "purple", 20_000)
    await rowMenu(a, row(OTHER), "Color tags")
    await a.click('.menu [data-item="tag-purple"]')
    await a.click(".list-title")
    expect(tagged.length === 7 && tagged.every((item) => item.colors === 7 && item.tint === item.tag && item.dots === 1) && onB, "FIG D2 each of the 7 color tags tints a figure and goes away, and a tag shows on Mac B", JSON.stringify(tagged))

    // ---- FIG D3: the Settings lines ----------------------------------------------------
    await openSettings(a)
    const lineA = { path: await settingsText(a, "folder", "figure-folder-path"), state: await settingsText(a, "folder", "figure-folder-state"), clear: await shown(a, '[data-action="clear-figure-folder"]'), change: await shown(a, '[data-action="change-figure-folder"]') }
    await a.locator('[data-action="clear-figure-folder"]').scrollIntoViewIfNeeded()
    await shot(a, "A-figures-settings")
    await closeSettings(a)
    await openSettings(b)
    const lineB = { path: await settingsText(b, "folder", "figure-folder-path"), state: await settingsText(b, "folder", "figure-folder-state"), clear: await shown(b, '[data-action="clear-figure-folder"]'), change: await shown(b, '[data-action="change-figure-folder"]') }
    await closeSettings(b)
    expect(lineA.path === root && lineA.state === "Linked" && lineA.clear && lineA.change && lineB.path === "None" && lineB.state === "Off" && !lineB.clear && lineB.change, "FIG D3 Settings, Folder has the Figure folder line: Linked on Mac A, None and Off on Mac B", JSON.stringify({ lineA, lineB }))

    // ---- FIG D4: no copy for a figure with no ink --------------------------------------
    const wait = 8000 - (Date.now() - rowsAt)
    if (wait > 0) await sleep(wait)
    const idle = changes(fig.before, snapshot(root))
    expect(idle.added.length === 0 && idle.removed.length === 0 && idle.changed.length === 0, "FIG D4 Mac A wrote no file for figures that have no ink, and changed no file of the folder", JSON.stringify(idle))

    // ---- FIG D5: the page has the pixel size of the PNG, the page tools are off --------
    const sizes = new Map()
    for (const relative of fig.relatives) sizes.set(path.basename(relative, ".png"), sizeOf(readFileSync(path.join(root, relative))))
    const pdfs = await hubPdfs()
    const sizeKeys = new Set(pdfs.map((pdf) => `${pdf.width}x${pdf.height}`))
    const pngKeys = new Set([...sizes.values()].map((size) => `${size.width}x${size.height}`))
    await open(b, HERO)
    await open(a, HERO)
    const aspectA = await aspectOf(a)
    const aspectB = await aspectOf(b)
    const toolsB = await pageTools(b)
    const toolsA = await pageTools(a)
    const pagesB = await b.locator(".content .page").count()
    expect(
      pdfs.length >= 1 && pdfs.every((pdf) => pdf.pages === 1) && [...pngKeys].every((key) => sizeKeys.has(key)) && sizeKeys.has(`${heroSize.width}x${heroSize.height}`) && Math.abs(aspectA - heroSize.width / heroSize.height) < 0.01 && Math.abs(aspectB - heroSize.width / heroSize.height) < 0.01 && pagesB === 1 && [...Object.values(toolsA), ...Object.values(toolsB)].every((tool) => tool.there > 0 && !tool.shown),
      `FIG D5 the page of a figure is one page of ${heroSize.width} x ${heroSize.height} pixels, and the Add, Select and page menu tools are off on both Macs`,
      JSON.stringify({ hubPdfs: pdfs.length, pdfSizes: [...sizeKeys], pngSizes: [...pngKeys], aspectA, aspectB, pagesB, toolsA, toolsB }),
    )
    await leave(a)

    // ---- FIG D6: two strokes on Mac B, the copy comes 5 s after the last ink change ----
    await stroke(b, 0.5, 11)
    await sleep(2000)
    await stroke(b, 0.7, 12)
    const lastInk = Date.now()
    const written = await until(() => Boolean(firstSeen()), 40_000)
    const first = firstSeen()
    const delay = first ? first.at - lastInk : -1
    await sleep(4500)
    const inodes = new Set(watcher.polls.filter((poll) => poll.ino !== null).map((poll) => poll.ino)).size
    const copyBytes = readFileSync(heroCopy)
    const copySize = sizeOf(copyBytes)
    const bandA = bandOf(0.5)
    const bandB = bandOf(0.7)
    const strokeOne = await diffPng(a, originalHero, copyBytes, [bandA])
    const strokeTwo = await diffPng(a, originalHero, copyBytes, [bandB])
    const strokeBoth = await diffPng(a, originalHero, copyBytes, [bandA, bandB])
    const afterWrite = changes(fig.before, snapshot(root))
    expect(
      written && delay >= 4500 && delay <= 12_000 && inodes === 1 && afterWrite.added.join("|") === `${HERO} (ink).png` && afterWrite.removed.length === 0 && afterWrite.changed.length === 0,
      `FIG D6 Mac A, with the figure closed, writes "${HERO} (ink).png" about 5 s after the last ink change on Mac B, one write for two strokes, and nothing else`,
      JSON.stringify({ delay, inodes, afterWrite }),
    )
    // The pen scales with the figure width (Q-A 3:5.3): a pen of 2 on a 2560 px figure is 2 x 2.56 = 5.12 pixels thick.
    // Before the scale each stroke changed about 3,100 pixels. Now it changes more than 6,000 (9,240 on 2026-11-29).
    expect(
      copySize.width === heroSize.width && copySize.height === heroSize.height && strokeBoth.same && strokeOne.inside > 6000 && strokeTwo.inside > 6000 && strokeBoth.outside === 0,
      "FIG D6 the copy has the pixel size of the original, both strokes are in it with the pen scaled to the figure width, and no other pixel changed",
      JSON.stringify({ copySize, strokeOne: strokeOne.inside, strokeTwo: strokeTwo.inside, outsideBands: strokeBoth.outside, bandA, bandB }),
    )
    copyFileSync(heroCopy, path.join(logDir, "desktop-figures-copy-hero.png"))
    await shot(b, "B-figure-open")

    // ---- FIG D7: Mac A shows the strokes of Mac B, the original is the same ------------
    await open(a, HERO)
    const strokesA = await waitStrokes(a, 2, 20_000)
    const strokesB = await strokeCount(b)
    expect(strokesA === 2 && strokesB === 2 && sha(readFileSync(heroFile)) === heroSha, "FIG D7 the 2 strokes of Mac B show on Mac A through the hub, and the original PNG has the same SHA-256", JSON.stringify({ strokesA, strokesB, sha: sha(readFileSync(heroFile)) === heroSha }))

    // ---- FIG D8: Export writes at once -------------------------------------------------
    if (!(await shown(a, ".tool-panel"))) await a.click('[data-action="tool-panel"]')
    await a.waitForSelector(".tool-panel", { state: "visible" })
    const exportButton = await a.textContent('.tool-panel [data-action="export"]')
    const clicked = Date.now()
    const before = inodeAt(clicked)
    await a.click('.tool-panel [data-action="export"]')
    const exportedPoll = await until(() => watcher.polls.find((poll) => poll.at > clicked && poll.ino !== null && poll.ino !== before), 10_000)
    const note = await a.textContent(".export-note")
    expect(
      Boolean(exportedPoll) && exportedPoll.at - clicked < 3000 && exportButton === "Export PNG" && note?.includes(`${HERO} (ink).png`) && sizeOf(readFileSync(heroCopy)).width === heroSize.width,
      "FIG D8 Export writes the copy at once, in the same file name and pixel size, and tells it",
      JSON.stringify({ ms: exportedPoll ? exportedPoll.at - clicked : null, exportButton, note }),
    )
    await a.click('[data-action="tool-panel"]')

    // ---- FIG D9: all ink erased writes the plain picture -------------------------------
    await b.click('[data-action="undo"]')
    await b.click('[data-action="undo"]')
    const erasedB = await waitStrokes(b, 0, 10_000)
    const erasedA = await waitStrokes(a, 0, 20_000)
    const plain = await until(() => existsSync(heroCopy) && sha(readFileSync(heroCopy)) === heroSha, 40_000)
    expect(erasedA === 0 && erasedB === 0 && plain && existsSync(heroCopy), "FIG D9 all ink erased writes the plain picture, the same bytes as the PNG, and the copy stays", JSON.stringify({ erasedA, erasedB, plain }))

    // ---- FIG D10: the originals are the same so far -------------------------------------
    const plainRun = changes(fig.before, snapshot(root))
    expect(plainRun.removed.length === 0 && plainRun.changed.length === 0 && plainRun.added.join("|") === `${HERO} (ink).png`, "FIG D10 every file of the temp copy has the same SHA-256 and name, and the only new file is the copy", JSON.stringify(plainRun))

    // ---- FIG D11: a changed original ----------------------------------------------------
    const flat = [232, 240, 255]
    const changedText = await a.evaluate(({ flat }) => {
      const canvas = document.createElement("canvas")
      canvas.width = 3000
      canvas.height = 1500
      const context = canvas.getContext("2d")
      context.fillStyle = `rgb(${flat.join(",")})`
      context.fillRect(0, 0, 3000, 1500)
      context.fillStyle = "rgb(30,60,200)"
      context.fillRect(2940, 1440, 60, 60)
      return canvas.toDataURL("image/png").split(",")[1]
    }, { flat })
    const changedPng = Buffer.from(changedText, "base64")
    await stroke(b, 0.5, 13)
    await until(() => existsSync(heroCopy) && sha(readFileSync(heroCopy)) !== heroSha, 40_000)
    await sleep(1500)
    await leave(a)
    await leave(b)
    const heroId = await idOf(a, HERO)
    writeFileSync(heroFile, changedPng)
    const rewritten = await until(() => existsSync(heroCopy) && sizeOf(readFileSync(heroCopy)).width === 3000, 60_000)
    const rewrittenBytes = readFileSync(heroCopy)
    const points = await readPng(a, rewrittenBytes, [[1280, 720], [1280, 750], [2995, 1495], [5, 5]])
    const flatSum = sum(flat)
    expect(
      rewritten && sizeOf(rewrittenBytes).width === 3000 && sizeOf(rewrittenBytes).height === 1500 && points.darkest[0] < flatSum - 150 && points.darkest[1] >= flatSum - 3 && near(points.pixels[2], [30, 60, 200]) && near(points.pixels[3], flat),
      "FIG D11 a changed original is shown and the copy is written again, with the ink at the same pixel (1280, 720) from the top left and not scaled to (1280, 750)",
      JSON.stringify({ size: sizeOf(rewrittenBytes), darkest: points.darkest, corner: points.pixels[2], topLeft: points.pixels[3] }),
    )
    copyFileSync(heroCopy, path.join(logDir, "desktop-figures-copy-changed.png"))
    await open(b, HERO)
    const aspectChanged = await aspectOf(b)
    const strokesChanged = await strokeCount(b)
    const changedPdfs = await until(async () => (await hubPdfs()).find((pdf) => pdf.width === 3000 && pdf.height === 1500), 30_000)
    expect(
      (await idOf(b, HERO)) === heroId && Math.abs(aspectChanged - 2) < 0.01 && strokesChanged === 1 && Boolean(changedPdfs) && changedPdfs.pages === 1 && (await names(a)).length === wanted.length,
      `FIG D11 the figure keeps its id and its stroke, the page is 3000 x 1500 now, and there are still ${wanted.length} figures`,
      JSON.stringify({ sameId: (await idOf(b, HERO)) === heroId, aspectChanged, strokesChanged, hubPdf: changedPdfs ?? null }),
    )
    await shot(b, "B-figure-changed")
    await leave(b)

    // ---- FIG D12: a deleted original ----------------------------------------------------
    const copyBefore = sha(readFileSync(heroCopy))
    rmSync(heroFile)
    await until(async () => (await names(b)).length === wanted.length - 1, 60_000)
    await a.click('[data-action="trash"]')
    await a.waitForSelector(`.row.trashed[data-name="${HERO}"]`, { timeout: 30_000 })
    const inTrash = await a.locator(`.row.trashed[data-name="${HERO}"]`).count()
    const copyStays = existsSync(heroCopy) && sha(readFileSync(heroCopy)) === copyBefore
    await a.locator(`.row.trashed[data-name="${HERO}"]`).scrollIntoViewIfNeeded()
    await shot(a, "A-figures-trash")
    await a.click(`.row.trashed[data-name="${HERO}"] [data-action="restore"]`)
    await a.waitForSelector(row(HERO), { timeout: 30_000 })
    // WHY a new scan: the PNG is still gone. A figure that a person restored must not go to the Trash again at each scan.
    const now = new Date()
    utimesSync(path.join(root, `${OTHER}.png`), now, now)
    await sleep(3000)
    const stays = (await a.locator(row(HERO)).count()) === 1 && (await a.locator(`.row.trashed[data-name="${HERO}"]`).count()) === 0
    await open(a, HERO)
    const strokesRestored = await waitStrokes(a, 1, 20_000)
    await leave(a)
    writeFileSync(heroFile, changedPng)
    await sleep(3000)
    const back = (await a.locator(row(HERO)).count()) === 1 && (await a.locator(`.row.trashed[data-name="${HERO}"]`).count()) === 0
    expect(
      inTrash === 1 && copyStays && stays && strokesRestored === 1 && back && (await names(b)).length === wanted.length,
      "FIG D12 a deleted original moves the figure to the Trash with its ink, Restore brings it back with the stroke, a new scan does not trash it again, and the copy stays",
      JSON.stringify({ inTrash, copyStays, stays, strokesRestored, back }),
    )

    // ---- FIG D13: the copy is replaced in one rename ------------------------------------
    watcher.stop()
    const seenAt = firstSeen()
    const after = watcher.polls.slice(watcher.polls.indexOf(seenAt))
    const missing = after.filter((poll) => poll.ino === null).length
    const distinct = new Set(after.map((poll) => poll.ino)).size
    const tempEvents = [...new Set(watcher.events.map((event) => event.name).filter((name) => TEMP_NAME.test(path.basename(name))))]
    const tempPolls = [...new Set(watcher.polls.flatMap((poll) => poll.temps))]
    const sameFolder = [...tempEvents, ...tempPolls].every((name) => !name.includes("/"))
    const left = readdirSync(root).filter((name) => TEMP_NAME.test(name))
    expect(
      Boolean(seenAt) && after.length > 500 && missing === 0 && distinct >= 3 && tempEvents.length >= 1 && sameFolder && left.length === 0,
      "FIG D13 the copy name never disappeared at any 10 ms poll after the first write, each write is a new file moved over it, the hidden temp file is in the same folder and none is left",
      JSON.stringify({ polls: after.length, missing, inodes: distinct, tempEvents: tempEvents.length, tempPolls: tempPolls.length, left }),
    )

    // ---- FIG D14: the setting empty ------------------------------------------------------
    await openSettings(a)
    await a.click('.settings-tab[data-section="folder"]')
    await a.click('[data-action="clear-figure-folder"]')
    const off = await until(async () => (await settingsText(a, "folder", "figure-folder-state")) === "Off", 15_000)
    const offPath = await settingsText(a, "folder", "figure-folder-path")
    await closeSettings(a)
    const offState = snapshot(root)
    copyFileSync(path.join(root, "oloop-03-xloop-qpcr.png"), path.join(root, "late.png"))
    await open(b, OTHER)
    await stroke(b, 0.5, 14)
    await sleep(9500)
    const lateOff = (await names(a)).includes("late") || (await names(b)).includes("late")
    const stillOff = changes(offState, snapshot(root))
    const refusal = await b.evaluate(async () => {
      const png = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0))
      const scan = await window.xPdfHost.scanFigures()
      try {
        await window.xPdfHost.writeFigureCopy("blog-figures/oloop-02-method.png", png)
        return { scan, write: "wrote" }
      } catch (error) {
        return { scan, write: String(error.message ?? error) }
      }
    })
    const bFiles = [...listNames(B.folder), ...listNames(B.userData)].filter((key) => COPY_SUFFIX.test(key))
    expect(
      off && offPath === "None" && !lateOff && stillOff.added.join("|") === "late.png" && stillOff.removed.length === 0 && stillOff.changed.length === 0 && !existsSync(otherCopy),
      "FIG D14 with the setting empty, Mac A scans nothing and writes nothing: a new PNG is not listed and a stroke on Mac B gets no copy after 9 s",
      JSON.stringify({ off, offPath, lateOff, stillOff }),
    )
    expect(
      refusal.scan.ok === false && /No figure folder is set/.test(refusal.scan.error) && /No figure folder is set/.test(refusal.write) && bFiles.length === 0,
      "FIG D14 Mac B, with the setting empty, scans nothing, refuses a forced write at the real IPC, and has no copy in its folders",
      JSON.stringify({ scan: refusal.scan, write: refusal.write, bFiles }),
    )
    await A.app.evaluate(({ dialog }, folder) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] })
    }, root)
    await openSettings(a)
    await a.click('.settings-tab[data-section="folder"]')
    await a.click('[data-action="change-figure-folder"]')
    const linked = await until(async () => (await settingsText(a, "folder", "figure-folder-state")) === "Linked", 15_000)
    await closeSettings(a)
    const lateOn = await until(async () => (await names(a)).includes("late"), 120_000)
    const otherWritten = await until(() => existsSync(otherCopy), 60_000)
    let otherInk = null
    if (otherWritten) {
      const otherBytes = readFileSync(otherCopy)
      otherInk = await diffPng(a, readFileSync(path.join(root, `${OTHER}.png`)), otherBytes, [bandOf(0.5)])
    }
    expect(linked && lateOn && otherWritten && otherInk.same && otherInk.inside > 1000 && otherInk.outside === 0, "FIG D14 when the setting is set again, the new PNG shows and the figure that got ink while it was empty gets its copy", JSON.stringify({ linked, lateOn, otherWritten, otherInk }))
    await leave(b)

    // ---- FIG D15: what x-pdf must leave alone -------------------------------------------
    const final = snapshot(root)
    const run = changes(fig.before, final)
    const fixed = [...fig.before.keys()].filter((key) => /\.pptx$|^src\/|^notes\.txt$|^\.hidden-figure\.png$|^stray \(ink\)\.png$/.test(key))
    const fixedSame = fixed.every((key) => final.get(key) === fig.before.get(key))
    const addedOk = run.added.every((key) => COPY_SUFFIX.test(key) || key === "late.png")
    const finalNames = await names(a)
    expect(
      run.removed.length === 0 && run.changed.join("|") === `${HERO}.png` && final.get(`${HERO}.png`) === sha(changedPng) && addedOk && fixed.length >= 8 && fixedSame && ![...final.keys()].some((key) => TEMP_NAME.test(path.basename(key))) && JSON.stringify(finalNames) === JSON.stringify([...wanted, "late"].sort()),
      "FIG D15 the copy of the stray copy, the hidden PNG, the .pptx files, the scripts in src and notes.txt have the same bytes and names, only (ink).png files and late.png were added, and none of them is a figure",
      JSON.stringify({ changed: run.changed, removed: run.removed, added: run.added, fixedCount: fixed.length, fixedSame, finalFigures: finalNames.length }),
    )

    // ---- FIG D16: the real folder is the same --------------------------------------------
    const realAfter = snapshot(fig.real)
    const realRun = changes(fig.realBefore, realAfter)
    expect(realRun.added.length === 0 && realRun.removed.length === 0 && realRun.changed.length === 0 && realAfter.size === fig.realBefore.size, `FIG D16 the real folder ${fig.real} has the same ${realAfter.size} files and folders and the same SHA-256 as before the run`, JSON.stringify(realRun))
  } finally {
    watcher.stop()
  }
}
