// The visual sweep and the overlap check of unit 4.2 (Q-A 18.6, Q-A 19.2 line 8).
// check-editor-polish3.mjs runs it last, once for each browser, and passes the
// helpers of check-editor.mjs in `kit`. `X_PDF_CHECK_ONLY=polish3` runs it with
// the other polish 3 steps.
//
// What it does:
// - It builds one rich state: groups, a tagged PDF, a PDF in the Trash, a 4
//   page PDF with a table of contents, ink, a highlight, a text box, a comment,
//   a picture and a bookmark.
// - For each theme (Light, Dark) and each window size it walks through every
//   screen, menu, panel and dialog of the app and takes one screenshot of each.
// - On the screens with a toolbar, a header, a tool panel, a side panel or
//   Settings, it measures the controls. P3-8a fails when two visible controls
//   overlap by more than 1 px.
//
// Screenshots: check-logs/sweep/<size>-<theme>-<screen>.png for WebKit (the
// engine of the iPads) and check-logs/sweep/chromium/ for Chromium.
// `X_PDF_SWEEP_DIR=<name>` changes the folder "sweep". WHY: the user wants to
// compare the shots before and after a fix.

import { mkdirSync } from "node:fs"
import path from "node:path"
import { makeTestPdf } from "../packages/editor/make-test-pdf.mjs"
import { dragHandle, makePicture, picturePixels, waitPictures } from "./check-editor-picture.mjs"
import { pathPage, tapPage } from "./check-editor-textbox.mjs"

// The four sizes of Q-A 19.2: iPad mini 5, M1 iPad upright, M1 iPad sideways, Mac window.
const SIZES = [
  { width: 768, height: 1024 },
  { width: 820, height: 1180 },
  { width: 1180, height: 820 },
  { width: 1440, height: 900 },
]
const THEMES = ["light", "dark", "high-contrast"]
// The sizes of the iPads. A button there is a touch target.
const TOUCH_WIDTH = 1180
const TOUCH_MIN = 44

// Runs in the page. Measures the controls inside the first visible element
// that matches `root`. A control counts when it is shown and not clipped away.
export const SCAN = ({ root, touch }) => {
  const rootEl = [...document.querySelectorAll(root)].find((el) => el.getClientRects().length > 0)
  if (!rootEl) return { present: false, pairs: [], small: [] }
  const labelOf = (el) => {
    const d = el.dataset
    const key = d.action ?? d.tool ?? d.mode ?? d.section ?? d.tab ?? d.item ?? d.setting ?? d.corner ?? d.tag ?? d.edge ?? ""
    const text = (el.getAttribute("aria-label") ?? el.getAttribute("title") ?? el.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 28)
    const cls = typeof el.className === "string" ? el.className.split(" ")[0] : ""
    return `${el.tagName.toLowerCase()}${cls ? `.${cls}` : ""}${key ? `[${key}]` : ""}${text ? ` "${text}"` : ""}`
  }
  const shown = (el) => {
    for (let p = el; p; p = p.parentElement) {
      const s = getComputedStyle(p)
      if (s.display === "none" || s.visibility === "hidden" || s.opacity === "0") return false
    }
    return true
  }
  const clipped = (el) => {
    const q = el.getBoundingClientRect()
    let l = Math.max(q.left, 0)
    let t = Math.max(q.top, 0)
    let r = Math.min(q.right, innerWidth)
    let b = Math.min(q.bottom, innerHeight)
    for (let p = el.parentElement; p; p = p.parentElement) {
      const s = getComputedStyle(p)
      if (s.overflowX === "visible" && s.overflowY === "visible") continue
      const c = p.getBoundingClientRect()
      l = Math.max(l, c.left)
      t = Math.max(t, c.top)
      r = Math.min(r, c.right)
      b = Math.min(b, c.bottom)
    }
    return { l, t, r, b, full: q }
  }
  const all = [...rootEl.querySelectorAll('button, input:not([type="hidden"]), select, textarea, [role="button"], summary, a[href]')]
    .filter(shown)
    .map((el) => ({ el, ...clipped(el) }))
    .filter((c) => c.r - c.l > 0 && c.b - c.t > 0)
  const pairs = []
  for (let i = 0; i < all.length; i++) {
    for (let j = i + 1; j < all.length; j++) {
      const a = all[i]
      const b = all[j]
      if (a.el.contains(b.el) || b.el.contains(a.el)) continue
      const w = Math.min(a.r, b.r) - Math.max(a.l, b.l)
      const h = Math.min(a.b, b.b) - Math.max(a.t, b.t)
      if (w > 1 && h > 1) pairs.push(`${labelOf(a.el)} and ${labelOf(b.el)} (${w.toFixed(0)} x ${h.toFixed(0)} px)`)
    }
  }
  const small = []
  if (touch) {
    for (const c of all) {
      if (!c.el.matches('button, [role="button"]')) continue
      const w = c.full.width
      const h = c.full.height
      if (w < 43.5 || h < 43.5) small.push(`${labelOf(c.el)} ${w.toFixed(0)} x ${h.toFixed(0)} px`)
    }
  }
  return { present: true, pairs, small }
}

export async function checkSweep(name, page, shot, kit) {
  const { expect, answerAsk, rowMenu, ensureSide, goToNumber, pageIds, isShown, dragPage, logDir } = kit
  const base = process.env.X_PDF_SWEEP_DIR ?? "sweep"
  const dir = name === "webkit" ? path.join(logDir, base) : path.join(logDir, base, name)
  mkdirSync(dir, { recursive: true })

  const row = (fileName) => `.row.file[data-name="${fileName}"]`
  const overlaps = new Map()
  const smalls = new Map()
  const unreachable = []
  let taken = 0

  const backToList = async () => {
    if (await isShown(page, ".list-bar")) return
    await page.click('[data-action="back"]')
    await page.waitForSelector(".list-bar", { state: "visible" })
  }
  const openFile = async (fileName) => {
    if (!(await isShown(page, row(fileName)))) await page.click('.row.group[data-name="Sweep group"] .row-main')
    await page.click(`${row(fileName)} .row-main`)
    await page.waitForFunction((n) => document.title === `${n} - x-pdf`, fileName, { timeout: 20_000 })
    await page.waitForSelector('.page[data-rendered="1"]', { timeout: 20_000 })
    await page.waitForTimeout(300)
  }
  const closePanels = async () => {
    for (const [panel, action] of [
      [".side-panel", "side-panel"],
      [".tool-panel", "tool-panel"],
    ]) {
      if (await isShown(page, panel)) await page.click(`[data-action="${action}"]`)
    }
  }
  const openSettings = async (section) => {
    await page.click('[data-action="settings"]:visible')
    await page.waitForSelector(".settings-dialog[open]")
    if (section) await page.click(`.settings-tab[data-section="${section}"]`)
  }
  const closeSettings = async () => {
    await page.keyboard.press("Escape")
    await page.waitForFunction(() => !document.querySelector(".settings-dialog[open]"), null, { timeout: 3000 })
  }
  const setTheme = async (value) => {
    await backToList()
    await openSettings("display")
    await page.selectOption('[data-setting="theme"]', value)
    await closeSettings()
    // WHY no wait for "system": it sets the theme of the Mac, which is Light here.
    if (value !== "system") await page.waitForFunction((v) => document.documentElement.dataset.theme === v, value, { timeout: 3000 })
  }
  // WHY: a screen that fails must not leave a menu or a dialog that blocks the next one.
  const recover = async () => {
    for (let i = 0; i < 3; i++) await page.keyboard.press("Escape").catch(() => undefined)
    await page.evaluate(() => document.querySelectorAll("dialog[open]").forEach((d) => d.close?.())).catch(() => undefined)
  }

  // ---- The rich state (at the size of the M1 iPad, in the Light theme) -----------------------
  await backToList()
  await page.setViewportSize({ width: 820, height: 1180 })
  await page.click('[data-action="new-group"]')
  await answerAsk(page, "Sweep group")
  await page.click('[data-action="new-group"]')
  await answerAsk(page, "Sweep spare")
  await page.click('.row.group[data-name="Sweep group"] .row-main')
  await page.waitForSelector('.row.group.selected[data-name="Sweep group"]')
  const addPdf = async (fileName, pages, outline = []) => {
    const buffer = makeTestPdf({ pages: pages.map((lines) => ({ lines })), outline })
    await page.setInputFiles("input.file-input", { name: `${fileName}.pdf`, mimeType: "application/pdf", buffer })
    await page.waitForSelector(row(fileName), { timeout: 15_000 })
  }
  await addPdf(
    "sweep-notes",
    [
      ["Chapter One", "A picture sits on this page"],
      ["Section 1.1", "Ink, a highlight and a text box"],
      ["Chapter Two", "A comment sits on this page"],
      ["Chapter Three", "The last page"],
    ],
    [{ title: "Chapter One", page: 1, children: [{ title: "Section 1.1", page: 2 }] }, { title: "Chapter Two", page: 3 }, { title: "Chapter Three", page: 4 }],
  )
  await addPdf("sweep-extra", [["A second PDF", "Some text on the page"]])
  await addPdf("sweep-old", [["A PDF in the Trash", "Some text on the page"]])
  await rowMenu(page, row("sweep-notes"), "Color tags")
  await page.click('.menu [data-item="tag-red"]')
  await page.click('.menu [data-item="tag-blue"]')
  await page.keyboard.press("Escape")
  await page.click(".list-title")
  await rowMenu(page, row("sweep-old"), "Delete")
  await page.waitForFunction((s) => !document.querySelector(s), row("sweep-old"), { timeout: 5000 })

  await openFile("sweep-notes")
  await closePanels()
  const [p1, p2, p3] = await pageIds(page)
  // Page 1: a picture and a bookmark.
  const png = await makePicture(page)
  await page.click('[data-action="picture"]')
  await page.setInputFiles('input[data-action="picture-file"]', png)
  await waitPictures(page, 1)
  const placed = await picturePixels(page)
  await page.click('[data-action="bookmark"]')
  // Page 2: a thin line, a wave, a highlight and a text box.
  await goToNumber(page, 2)
  await page.click('[data-tool="pen"]')
  await dragPage(page, p2, { pointerType: "pen", pointerId: 81, from: [0.1, 0.5], to: [0.9, 0.5], steps: 20 })
  await pathPage(page, p2, [[0.1, 0.62], [0.3, 0.57], [0.5, 0.66], [0.7, 0.57], [0.9, 0.62]], 82)
  await page.click('[data-tool="highlighter"]')
  await dragPage(page, p2, { pointerType: "pen", pointerId: 83, from: [0.1, 0.3], to: [0.7, 0.3], steps: 20 })
  await page.click('[data-tool="text"]')
  await tapPage(page, p2, [0.2, 0.75], 84)
  await page.keyboard.type("Text box on the page")
  await tapPage(page, p2, [0.5, 0.93], 85)
  // Page 3: a comment.
  await goToNumber(page, 3)
  await page.click('[data-tool="comment"]')
  await tapPage(page, p3, [0.6, 0.4], 86)
  await page.waitForSelector(".comment-card", { state: "visible" })
  await page.keyboard.type("A comment on the page")
  await tapPage(page, p3, [0.8, 0.85], 87)
  await page.click('[data-tool="pen"]')
  await page.waitForTimeout(300)
  await backToList()

  // ---- One screen: scan, then take the screenshot ---------------------------------------------
  await openSettings("toolbar")
  await page.evaluate(() => {
    const key = "x-pdf.floating-toolbar"
    localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key) ?? "{}"), x: 1, y: 1 }))
  })
  await page.check('[data-setting="floating-toolbar"]')
  await closeSettings()
  let prefix = ""
  let touch = false
  const spent = { scan: 0, shot: 0 }
  // With `soft` true, a root that is not on the screen gives false at once and
  // records nothing, so the caller can open the screen again.
  const snap = async (screen, roots = [], soft = false) => {
    if (roots.includes(".view-bar")) roots = [...roots, ".floating-toolbar"]
    await page.waitForTimeout(150)
    const scanStart = Date.now()
    for (const root of roots) {
      const found = await page.evaluate(SCAN, { root, touch })
      if (!found.present) {
        if (soft) return false
        unreachable.push(`${prefix} ${screen}: ${root} is not on the screen`)
        continue
      }
      for (const pair of found.pairs) {
        const key = `${screen}: ${pair}`
        overlaps.set(key, [...(overlaps.get(key) ?? []), prefix])
      }
      for (const item of found.small) {
        const key = `${screen}: ${item}`
        smalls.set(key, [...(smalls.get(key) ?? []), prefix])
      }
    }
    const shotStart = Date.now()
    spent.scan += shotStart - scanStart
    await page.screenshot({ path: path.join(dir, `${prefix}-${screen}.png`) })
    spent.shot += Date.now() - shotStart
    taken += 1
    return true
  }
  // WHY: the list draws its rows again on each update of the library, and that
  // closes an open menu on purpose (list/file-list.ts render calls closeMenu).
  // A late update (the hub, a thumbnail) in the middle of a screen made the
  // size steps P3-8b and P3-8c fail at random in WebKit (unit 4.8). So wait
  // until the page has had no change in the DOM for 400 ms, then open the menu.
  const settleList = () =>
    page.evaluate(
      ({ quiet, limit }) =>
        new Promise((resolve) => {
          let timer = 0
          let stop = 0
          const observer = new MutationObserver(() => {
            clearTimeout(timer)
            timer = setTimeout(done, quiet)
          })
          function done() {
            observer.disconnect()
            clearTimeout(timer)
            clearTimeout(stop)
            resolve(true)
          }
          observer.observe(document.body, { childList: true, subtree: true })
          timer = setTimeout(done, quiet)
          stop = setTimeout(done, limit)
        }),
      { quiet: 400, limit: 4000 },
    )
  // Opens a menu and scans it. A redraw can still close it between the open and the scan.
  // Then the menu opens again, at most 3 times. A real fault fails 3 times.
  const menuScreen = async (screen, open) => {
    for (let attempt = 1; attempt <= 3; attempt++) {
      await settleList()
      await open()
      await page.waitForSelector(".menu .menu-item")
      if (await snap(screen, [".menu"], attempt < 3)) return
    }
  }
  // WHY: at 1180x820 and 1440x900 the items sit below the first screen of the page. The shot
  // must show them, so scroll the page fraction to 45 percent of the view first.
  const reveal = async (pageId, fraction) => {
    await page.evaluate(
      ({ id, fy }) => {
        const scroller = document.querySelector(".scroller")
        const el = document.querySelector(`.page[data-page-id="${id}"]`)
        if (!scroller || !el) return
        const view = scroller.getBoundingClientRect()
        const box = el.getBoundingClientRect()
        scroller.scrollTop += box.top + box.height * fy - (view.top + view.height * 0.45)
      },
      { id: pageId, fy: fraction },
    )
    await page.waitForTimeout(200)
  }
  const screen = async (label, run) => {
    try {
      await run()
    } catch (error) {
      unreachable.push(`${prefix} ${label}: ${String(error?.message ?? error).split("\n")[0]}`)
      await recover()
    }
  }

  const sweep = async () => {
    // The file list.
    await backToList()
    await screen("list", async () => {
      // WHY: a tap on a group row folds it. The list must show its PDFs.
      if (!(await isShown(page, row("sweep-notes")))) await page.click('.row.group[data-name="Sweep group"] .row-main')
      await page.waitForSelector(row("sweep-notes"), { state: "visible" })
      await snap("list", [".list-bar"])
    })
    await screen("list-row-menu", async () => {
      await menuScreen("list-row-menu", () => page.click(`${row("sweep-notes")} .row-menu`))
      await page.keyboard.press("Escape")
    })
    await screen("list-group-menu", async () => {
      await menuScreen("list-group-menu", () => page.click('.row.group[data-name="Sweep group"] .row-menu'))
      await page.keyboard.press("Escape")
    })
    await screen("list-color-filter", async () => {
      await page.click('.tag-filter-dot[data-tag="red"]')
      await page.waitForSelector(".row.found")
      await snap("list-color-filter", [".list-bar"])
      await page.click('.tag-filter-dot[data-tag="red"]')
    })
    await screen("list-search", async () => {
      await page.fill(".list-search", "sweep")
      await page.waitForSelector(".row.found")
      await snap("list-search", [".list-bar"])
      await page.fill(".list-search", "")
    })
    await screen("list-trash", async () => {
      await page.click('[data-action="trash"]')
      await page.waitForSelector(".row.trashed")
      await snap("list-trash", [".list-bar"])
      await page.click('[data-action="trash"]')
    })
    // The dialogs.
    await screen("dialog-name", async () => {
      await page.click('[data-action="new-group"]')
      await page.waitForSelector(".ask-dialog[open]")
      await snap("dialog-name", [".ask-dialog[open]"])
      await page.click('.ask-dialog[open] [data-action="cancel"]')
      await page.waitForSelector(".ask-dialog", { state: "detached" })
    })
    await screen("dialog-notebook", async () => {
      await page.click('[data-action="new-notebook"]')
      await page.waitForSelector(".notebook-dialog[open]")
      await snap("dialog-notebook", [".notebook-dialog[open]"])
      await page.click('.notebook-dialog[open] [data-action="cancel"]')
      await page.waitForSelector(".notebook-dialog", { state: "detached" })
    })
    await screen("dialog-confirm", async () => {
      await settleList()
      await rowMenu(page, '.row.group[data-name="Sweep spare"]', "Delete")
      await page.waitForSelector(".ask-dialog[open]")
      await snap("dialog-confirm", [".ask-dialog[open]"])
      await page.click('.ask-dialog[open] [data-action="cancel"]')
      await page.waitForSelector(".ask-dialog", { state: "detached" })
    })
    // Settings, every section.
    await screen("settings", async () => {
      await openSettings(null)
      const sections = await page.$$eval(".settings-tab", (nodes) => nodes.map((n) => n.dataset.section))
      for (const section of sections) {
        await page.click(`.settings-tab[data-section="${section}"]`)
        await page.waitForTimeout(250)
        await snap(`settings-${section}`, [".settings-dialog"])
      }
      await closeSettings()
    })

    // The PDF view.
    await screen("view", async () => {
      await openFile("sweep-notes")
      await closePanels()
      await goToNumber(page, 2)
      await page.click('[data-tool="pen"]')
      await snap("view", [".view-bar"])
    })
    await screen("view-color", async () => {
      await page.click(".color-button")
      await page.waitForSelector(".color-picker", { state: "visible" })
      await snap("view-color", [".view-bar", ".color-picker"])
      await page.keyboard.press("Escape")
    })
    await screen("view-folded", async () => {
      await page.click('[data-action="fold-toolbar"]')
      await snap("view-folded", [".view-bar"])
      await page.click('[data-action="fold-toolbar"]')
    })
    await screen("view-hidden", async () => {
      await page.click('[data-action="hide-toolbar"]')
      await page.waitForSelector('[data-action="show-toolbar"]', { state: "visible" })
      await snap("view-hidden")
      await page.click('[data-action="show-toolbar"]')
      await page.waitForSelector(".view-bar", { state: "visible" })
    })

    // The side panel.
    await screen("side", async () => {
      await ensureSide(page)
      await snap("side-pages", [".side-panel"])
      await dragHandle(page, '.panel-edge[data-side="left"]', 80, 0)
      await snap("side-resized", [".side-panel"])
      await page.locator('.panel-edge[data-side="left"]').dblclick()
      await page.click('.pages-tab .thumb-item [data-action="page-menu"]')
      await page.waitForSelector(".menu")
      await page.click('.menu [data-item="add-page"]')
      await snap("side-page-menu", [".menu"])
      await page.keyboard.press("Escape")
      await page.waitForFunction(() => !document.querySelector(".menu"), null, { timeout: 3000 }).catch(() => undefined)
      await page.click('[data-action="select-pages"]')
      await page.waitForSelector(".select-bar", { state: "visible" })
      await snap("side-select", [".side-panel"])
      await page.click('[data-action="select-done"]')
      await page.click('.tab-button[data-tab="contents"]')
      // WHY: the first shot showed "Reading the table of contents" at 820x1180.
      await page.waitForSelector(".contents-row", { state: "visible" })
      await snap("side-contents", [".side-panel"])
      await page.click('.tab-button[data-tab="bookmarks"]')
      await snap("side-bookmarks", [".side-panel"])
      await page.click('.tab-button[data-tab="pages"]')
      await closePanels()
    })

    // The tool panel: search with the switch, and Export.
    await screen("tool", async () => {
      await page.click('[data-action="tool-panel"]')
      await page.waitForSelector(".tool-panel", { state: "visible" })
      await page.click('.search-mode[data-mode="pdf"]')
      await page.fill(".search-field", "chapter")
      await page.waitForFunction(() => document.querySelector(".search-count")?.textContent?.trim() === "1 of 3", null, { timeout: 8000 })
      await snap("tool-search", [".tool-panel", ".view-bar"])
      await page.click('.search-mode[data-mode="notes"]')
      await page.fill(".search-field", "text box")
      await page.waitForFunction(() => /^1 of/.test(document.querySelector(".search-count")?.textContent?.trim() ?? ""), null, { timeout: 8000 })
      await snap("tool-search-notes", [".tool-panel"])
      await page.fill(".search-field", "")
      await page.click('.search-mode[data-mode="pdf"]')
      await page.locator('.tool-panel [data-action="export"]').scrollIntoViewIfNeeded()
      await snap("tool-export", [".tool-panel"])
      await closePanels()
    })

    // The lasso with the move handle on a thin line.
    await screen("lasso", async () => {
      await goToNumber(page, 2)
      await page.click('[data-tool="lasso"]')
      await page.waitForTimeout(200)
      await reveal(p2, 0.5)
      await pathPage(page, p2, [[0.03, 0.44], [0.97, 0.44], [0.97, 0.55], [0.03, 0.55], [0.03, 0.45]], 91)
      await page.waitForSelector(".lasso-box[data-count='1']", { state: "visible", timeout: 4000 })
      await snap("lasso", [".lasso-layer"])
      await page.click('[data-tool="pen"]')
    })
    // A text box in edit.
    await screen("text-edit", async () => {
      await goToNumber(page, 2)
      await page.click('[data-tool="text"]')
      await reveal(p2, 0.75)
      await tapPage(page, p2, [0.25, 0.755], 92)
      // WHY .text-edit: the .text-editor wrapper has no size, so it never counts as visible.
      await page.waitForSelector(".text-edit", { state: "visible" })
      await snap("text-edit")
      await tapPage(page, p2, [0.5, 0.93], 93)
      await page.click('[data-tool="pen"]')
    })
    // A comment card.
    await screen("comment-card", async () => {
      await goToNumber(page, 3)
      await reveal(p3, 0.4)
      await page.click(".note-icon")
      await page.waitForSelector(".comment-card", { state: "visible" })
      await snap("comment-card")
      await page.keyboard.press("Escape")
      if (await isShown(page, ".comment-card")) {
        await page.click('[data-tool="comment"]')
        await tapPage(page, p3, [0.8, 0.85], 94)
        await page.click('[data-tool="pen"]')
      }
    })
    // The crop frame of a picture.
    await screen("crop", async () => {
      await goToNumber(page, 1)
      await page.click('[data-tool="lasso"]')
      await page.waitForTimeout(200)
      const x0 = placed.x - 0.04
      const x1 = placed.x + placed.w + 0.04
      const y0 = placed.y - 0.04
      const y1 = placed.y + placed.h + 0.04
      await reveal(p1, placed.y + placed.h / 2)
      await pathPage(page, p1, [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0 + 0.01]], 95)
      await page.waitForSelector(".lasso-box[data-count='1']", { state: "visible", timeout: 4000 })
      await page.click('[data-action="lasso-crop"]')
      await page.waitForSelector(".picture-crop:not([hidden])")
      await snap("crop", [".picture-crop"])
      await page.keyboard.press("Escape")
      await page.click('[data-tool="pen"]')
    })
    await backToList()
  }

  // ---- The loop: each theme, each size ------------------------------------------------------
  // WHY a short timeout: a screen that cannot be reached must fail in seconds, not in 30 s.
  page.setDefaultTimeout(5000)
  // WHY X_PDF_SWEEP_QUICK: one size in one theme, to repair a screen fast.
  const quick = process.env.X_PDF_SWEEP_QUICK === "1"
  const themes = quick ? THEMES.slice(0, 1) : THEMES
  const sizes = quick ? SIZES.slice(0, 1) : SIZES
  for (const theme of themes) {
    await setTheme(theme)
    for (const size of sizes) {
      prefix = `${size.width}x${size.height}-${theme}`
      touch = size.width <= TOUCH_WIDTH
      await page.setViewportSize(size)
      await page.waitForTimeout(400)
      const start = Date.now()
      const before = taken
      const missed = unreachable.length
      spent.scan = 0
      spent.shot = 0
      await sweep()
      console.log(`    sweep ${name} ${prefix}: ${taken - before} screens in ${((Date.now() - start) / 1000).toFixed(1)} s (scan ${(spent.scan / 1000).toFixed(1)} s, screenshots ${(spent.shot / 1000).toFixed(1)} s)`)
      for (const line of unreachable.slice(missed)) console.log(`    sweep ${name} missed: ${line}`)
    }
  }
  await page.setViewportSize({ width: 820, height: 1180 })
  await setTheme("system")
  await openSettings("toolbar")
  await page.uncheck('[data-setting="floating-toolbar"]')
  await closeSettings()
  page.setDefaultTimeout(30_000)

  // ---- The verdict --------------------------------------------------------------------------
  const lines = (map) => [...map].map(([key, where]) => `${key} [${where.length}x: ${where.slice(0, 3).join(", ")}${where.length > 3 ? ", ..." : ""}]`)
  expect(overlaps.size === 0, `${name}: P3-8a no two visible controls overlap in the list header, the toolbar, the tool panel, the side panel, Settings and the dialogs (4 sizes, Light and Dark)`, overlaps.size === 0 ? "no overlap" : lines(overlaps).join("; "))
  expect(unreachable.length === 0, `${name}: P3-8b the sweep reaches every screen`, unreachable.length === 0 ? "every screen reached" : unreachable.slice(0, 12).join("; "))
   // A combination of theme and size has 31 screens, including the resized panel.
  const combinations = themes.length * sizes.length
  expect(taken >= combinations * 31, `${name}: P3-8c the sweep takes its 31 screenshots for each theme and size in ${path.relative(logDir, dir)}`, `${taken} screenshots for ${combinations} combinations`)
  // WHY only printed: the brief fails the check on an overlap, not on a small button.
  // The list is the input for the fixes of the sweep.
  console.log(`    sweep ${name}: ${taken} screenshots in ${dir}`)
  for (const line of lines(smalls)) console.log(`    sweep ${name}: button under 44 px: ${line}`)
}
