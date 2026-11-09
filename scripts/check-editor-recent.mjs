// The browser steps RL1 to RL14 of unit 4.1: the Recent part of the file list
// (Q-A 18.4). check-editor.mjs runs them after the steps of unit 3.2, once for
// each browser, and passes its helpers. `X_PDF_CHECK_ONLY=recent` runs them
// alone.
//
// WHY a separate file: check-editor.mjs is long. These steps need only the
// helpers that it passes in `kit`, and the context, for the second device.
//
// The steps work at 768 x 1024, the size of the iPad mini 5. They start from
// an empty Recent list: the earlier steps opened many PDFs.

import { makeTestPdf } from "../packages/editor/make-test-pdf.mjs"

export async function checkRecent(name, page, shot, kit, context) {
  const { expect, answerAsk, rowMenu, touchDragRow, mouseDragRow } = kit
  const row = (fileName) => `.row.file[data-name="${fileName}"]`
  const recentRow = (fileName) => `.recent .row.recent-row[data-name="${fileName}"]`
  const waitReady = () => page.waitForSelector("body[data-ready='1']", { timeout: 20_000 })
  const backToList = async () => {
    await page.click('[data-action="back"]')
    await page.waitForSelector(".list-bar", { state: "visible" })
  }
  const openFile = async (fileName) => {
    await page.click(`${row(fileName)} .row-main`)
    await page.waitForFunction((n) => document.title === `${n} - x-pdf`, fileName, { timeout: 20_000 })
    await page.waitForSelector('.page[data-rendered="1"]', { timeout: 20_000 })
  }
  const addFile = async (fileName) => {
    const buffer = makeTestPdf({ pages: [{ lines: [fileName, "Some text on the page"] }] })
    await page.setInputFiles("input.file-input", { name: `${fileName}.pdf`, mimeType: "application/pdf", buffer })
    await page.waitForSelector(row(fileName), { timeout: 15_000 })
  }
  const names = () => page.$$eval(".recent .recent-row", (nodes) => nodes.map((n) => n.dataset.name))
  const waitNames = (wanted) =>
    page
      .waitForFunction((wanted) => JSON.stringify([...document.querySelectorAll(".recent .recent-row")].map((n) => n.dataset.name)) === JSON.stringify(wanted), wanted, { timeout: 5000 })
      .catch(() => undefined)
  const showNames = (list) => list.join(", ") || "(none)"
  const partCount = () => page.locator(".recent").count()
  // WHY wait for "Synced" before a reload: a reload in the middle of the byte
  // checks of the sync pass cancels fetches, and WebKit reports each one as a
  // page error. The full run has about 30 PDFs, so the pass is long.
  const reload = async () => {
    await page.waitForSelector('.sync-status[data-state="synced"]', { timeout: 30_000 })
    await page.reload()
    await waitReady()
  }
  const pathOf = (fileName) => page.evaluate((s) => document.querySelector(s)?.querySelector(".row-path")?.textContent ?? null, recentRow(fileName))
  const dragRow = (from, to) => (name === "webkit" ? touchDragRow(page, from, to) : mouseDragRow(page, from, to))

  await page.setViewportSize({ width: 768, height: 1024 })
  if (await page.locator('[data-action="back"]').isVisible()) await backToList()

  // RL1. A broken saved list gives no Recent part and no error. A new group
  // gets the new PDFs, so every row has the same known path.
  await page.evaluate(() => {
    localStorage.setItem("x-pdf.recent", "{broken")
    localStorage.removeItem("x-pdf.recent-folded")
  })
  await reload()
  expect((await partCount()) === 0, `${name}: RL1a a broken saved list gives no Recent part and no empty heading`, `${await partCount()} parts`)
  await page.click('[data-action="new-group"]')
  await answerAsk(page, "Recent group")
  await page.click('[data-action="new-group"]')
  await answerAsk(page, "Recent other")
  await page.click('.row.group[data-name="Recent group"] .row-main')
  await page.waitForSelector('.row.group.selected[data-name="Recent group"]')
  for (const fileName of ["recent-a", "recent-b", "recent-c"]) await addFile(fileName)
  expect((await partCount()) === 0, `${name}: RL1b a PDF that came in but was not opened is not in Recent`, `${await partCount()} parts`)

  // RL2. Three PDFs opened in a row show newest first.
  for (const fileName of ["recent-a", "recent-b", "recent-c"]) {
    await openFile(fileName)
    await backToList()
  }
  await waitNames(["recent-c", "recent-b", "recent-a"])
  const order = await names()
  expect(JSON.stringify(order) === JSON.stringify(["recent-c", "recent-b", "recent-a"]), `${name}: RL2 three opened PDFs show newest first`, showNames(order))

  // RL3. Open the first one again: it moves to the top, with no duplicate.
  await openFile("recent-a")
  await backToList()
  await waitNames(["recent-a", "recent-c", "recent-b"])
  const again = await names()
  expect(JSON.stringify(again) === JSON.stringify(["recent-a", "recent-c", "recent-b"]), `${name}: RL3 a PDF that opens again moves to the top and shows once`, showNames(again))

  // RL4. A Recent row looks like a normal row: a picture holder, the name, the
  // page count, the date and the group path.
  await page.waitForSelector(`${recentRow("recent-a")} .thumb`)
  const look = await page.evaluate((s) => {
    const node = document.querySelector(s)
    return { thumb: !!node?.querySelector(".thumb"), detail: node?.querySelector(".row-detail")?.textContent ?? "", date: node?.querySelector(".row-date")?.textContent ?? "", path: node?.querySelector(".row-path")?.textContent ?? "", menu: !!node?.querySelector(".row-menu") }
  }, recentRow("recent-a"))
  expect(look.thumb && look.menu && /^1 page$/.test(look.detail) && /^(Today|Yesterday|\d)/.test(look.date) && look.path === "Recent group", `${name}: RL4 a Recent row shows picture, pages, date, group path and a menu`, JSON.stringify(look))
  await shot(page, "recent-list")

  // RL5. The list stays after a reload. Fold the part, reload, it stays folded.
  await reload()
  const reloaded = await names()
  expect(JSON.stringify(reloaded) === JSON.stringify(["recent-a", "recent-c", "recent-b"]), `${name}: RL5a the Recent list stays after a reload`, showNames(reloaded))
  await page.click('[data-action="recent-fold"]')
  await waitNames([])
  const foldedNow = await page.evaluate(() => ({ rows: document.querySelectorAll(".recent .recent-row").length, folded: document.querySelector(".recent")?.dataset.folded, expanded: document.querySelector('[data-action="recent-fold"]')?.getAttribute("aria-expanded") }))
  expect(foldedNow.rows === 0 && foldedNow.folded === "true" && foldedNow.expanded === "false", `${name}: RL5b the fold button hides the rows and keeps the heading`, JSON.stringify(foldedNow))
  await shot(page, "recent-folded")
  await reload()
  const foldedAfter = await page.evaluate(() => ({ rows: document.querySelectorAll(".recent .recent-row").length, folded: document.querySelector(".recent")?.dataset.folded }))
  expect(foldedAfter.rows === 0 && foldedAfter.folded === "true", `${name}: RL5c the part stays folded after a reload`, JSON.stringify(foldedAfter))
  await page.click('[data-action="recent-fold"]')
  await waitNames(["recent-a", "recent-c", "recent-b"])
  expect((await names()).length === 3, `${name}: RL5d the fold button shows the rows again`)

  // RL6. Text in the search box hides the part. Clearing it shows the part.
  await page.fill(".list-search", "recent-b")
  await page.waitForSelector(".row.found")
  const whileSearching = { parts: await partCount(), found: await page.locator(".row.found").count() }
  await shot(page, "recent-search")
  await page.fill(".list-search", "")
  await waitNames(["recent-a", "recent-c", "recent-b"])
  expect(whileSearching.parts === 0 && whileSearching.found === 1 && (await partCount()) === 1, `${name}: RL6 the search hides the part and clearing it shows the part again`, `during the search ${whileSearching.parts} parts, ${whileSearching.found} found, after ${await partCount()} parts`)

  // RL7. A PDF in the Trash leaves the part. Restore brings it back.
  await rowMenu(page, row("recent-b"), "Delete")
  await waitNames(["recent-a", "recent-c"])
  const trashed = await names()
  await page.click('[data-action="trash"]')
  await page.click('.row.trashed[data-name="recent-b"] [data-action="restore"]')
  await waitNames(["recent-a", "recent-c", "recent-b"])
  const restored = await names()
  await page.click('[data-action="trash"]')
  expect(JSON.stringify(trashed) === JSON.stringify(["recent-a", "recent-c"]) && JSON.stringify(restored) === JSON.stringify(["recent-a", "recent-c", "recent-b"]), `${name}: RL7 a trashed PDF leaves the part and comes back with Restore`, `in the Trash ${showNames(trashed)}, restored ${showNames(restored)}`)

  // RL8. The menu of a Recent row has the items of a normal row and "Remove
  // from Recent". The item removes only the Recent row.
  await page.click(`${recentRow("recent-c")} .row-menu`)
  await page.waitForSelector(".menu .menu-item")
  const items = await page.$$eval(".menu .menu-item", (nodes) => nodes.map((n) => n.textContent))
  await page.click('.menu .menu-item:text-is("Remove from Recent")')
  await waitNames(["recent-a", "recent-b"])
  const removed = await names()
  const stays = { row: await page.locator(row("recent-c")).count(), depth: await page.evaluate((s) => document.querySelector(s)?.style.getPropertyValue("--depth"), row("recent-c")) }
  expect(JSON.stringify(items) === JSON.stringify(["Remove from Recent", "Rename", "Move to group", "Color tags", "Export", "Delete"]), `${name}: RL8a the menu of a Recent row has the normal items and Remove from Recent`, items.join(", "))
  expect(JSON.stringify(removed) === JSON.stringify(["recent-a", "recent-b"]) && stays.row === 1 && stays.depth === "1", `${name}: RL8b Remove from Recent leaves the PDF in its group`, `Recent ${showNames(removed)}, tree rows ${stays.row}, depth ${stays.depth}`)

  // RL9. A new notebook counts as opened when it is opened, not before.
  await page.click('[data-action="new-notebook"]')
  await page.waitForSelector(".notebook-dialog[open]")
  await page.fill(".notebook-dialog .ask-input", "Recent book")
  await page.click('.notebook-dialog [data-action="ok"]')
  await page.waitForSelector(row("Recent book"))
  const beforeBook = await names()
  await openFile("Recent book")
  await backToList()
  await waitNames(["Recent book", "recent-a", "recent-b"])
  const afterBook = await names()
  expect(JSON.stringify(beforeBook) === JSON.stringify(["recent-a", "recent-b"]) && JSON.stringify(afterBook) === JSON.stringify(["Recent book", "recent-a", "recent-b"]), `${name}: RL9 a new notebook is in Recent after it opens`, `before ${showNames(beforeBook)}, after ${showNames(afterBook)}`)

  // RL10. A move and a rename show at once in the Recent row.
  await rowMenu(page, row("recent-b"), "Move to group")
  await page.click('.menu .menu-item:text-is("Recent other")')
  await page.waitForFunction((s) => document.querySelector(s)?.querySelector(".row-path")?.textContent === "Recent other", recentRow("recent-b"), { timeout: 5000 }).catch(() => undefined)
  const movedPath = await pathOf("recent-b")
  await rowMenu(page, recentRow("recent-b"), "Rename")
  await answerAsk(page, "recent-b renamed")
  await waitNames(["Recent book", "recent-a", "recent-b renamed"])
  const renamed = await names()
  expect(movedPath === "Recent other" && JSON.stringify(renamed) === JSON.stringify(["Recent book", "recent-a", "recent-b renamed"]), `${name}: RL10 a move and a rename show at once in the Recent row`, `path ${movedPath}, names ${showNames(renamed)}`)

  // RL11. A drag from a Recent row moves the PDF like a drag from its normal
  // row (a long press and touch in WebKit, the mouse in Chromium).
  await page.locator('.row.group[data-name="Recent other"]').scrollIntoViewIfNeeded()
  await dragRow(recentRow("recent-a"), '.row.group[data-name="Recent other"]')
  await page.waitForFunction((s) => document.querySelector(s)?.querySelector(".row-path")?.textContent === "Recent other", recentRow("recent-a"), { timeout: 5000 }).catch(() => undefined)
  const dragged = await pathOf("recent-a")
  expect(dragged === "Recent other", `${name}: RL11 a drag from a Recent row moves the PDF into a group`, `path ${dragged}`)

  // RL12. Touch targets of 44 px, the theme colors and the rem sizes.
  await page.waitForTimeout(500)
  const sizes = await page.evaluate(() => {
    const head = document.querySelector('[data-action="recent-fold"]')
    const rowMenu = document.querySelector(".recent .row-menu")
    const rowMain = document.querySelector(".recent .row-main")
    const box = (node) => node.getBoundingClientRect()
    const before = { head: box(head).height, menuW: box(rowMenu).width, menuH: box(rowMenu).height, main: box(rowMain).height }
    // WHY a red --muted: the heading must read the theme variable, not a fixed color.
    const root = document.documentElement
    const oldMuted = root.style.getPropertyValue("--muted")
    root.style.setProperty("--muted", "rgb(255, 0, 0)")
    const color = getComputedStyle(head).color
    if (oldMuted === "") root.style.removeProperty("--muted")
    else root.style.setProperty("--muted", oldMuted)
    // WHY a bigger root size: the heights are in rem, so they follow the UI scale.
    const oldSize = root.style.fontSize
    root.style.fontSize = "24px"
    const big = { head: box(head).height, main: box(rowMain).height }
    root.style.fontSize = oldSize
    return { before, color, big }
  })
  expect(sizes.before.head >= 43.5 && sizes.before.menuW >= 43.5 && sizes.before.menuH >= 43.5 && sizes.before.main >= 43.5, `${name}: RL12a the fold button, the row and the menu button are at least 44 px`, JSON.stringify(sizes.before))
  expect(sizes.color === "rgb(255, 0, 0)", `${name}: RL12b the heading takes its color from the theme variable`, sizes.color)
  expect(Math.abs(sizes.big.head - sizes.before.head * 1.5) < 1 && Math.abs(sizes.big.main - sizes.before.main * 1.5) < 1, `${name}: RL12c the heights follow the root size (rem)`, `fold button ${sizes.before.head} to ${sizes.big.head}, row ${sizes.before.main} to ${sizes.big.main}`)

  // RL13. Another device (a new browser context) with the same hub keeps its
  // own list. It opens a PDF that the first device never opened.
  await addFile("recent-spare")
  const firstBefore = await names()
  const origin = new URL(page.url()).origin
  const second = await context.browser().newContext({ ignoreHTTPSErrors: true, hasTouch: true, viewport: { width: 768, height: 1024 } })
  const problems2 = []
  try {
    const other = await second.newPage()
    other.on("pageerror", (error) => problems2.push(`pageerror: ${error.message}`))
    await other.goto(`${origin}/`)
    await other.waitForSelector("body[data-ready='1']", { timeout: 20_000 })
    // WHY the search: the new PDF can sit in a group that is closed on this device.
    await other.fill(".list-search", "recent-spare")
    await other.waitForSelector('.row.file[data-name="recent-spare"]:not(.downloading)', { timeout: 30_000 })
    const emptyStart = await other.locator(".recent").count()
    await other.click('.row.file[data-name="recent-spare"] .row-main')
    await other.waitForFunction(() => document.title === "recent-spare - x-pdf", null, { timeout: 20_000 })
    await other.waitForSelector('.page[data-rendered="1"]', { timeout: 20_000 })
    await other.click('[data-action="back"]')
    await other.waitForSelector(".list-bar", { state: "visible" })
    await other.fill(".list-search", "")
    await other.waitForSelector(".recent .recent-row")
    const secondNames = await other.$$eval(".recent .recent-row", (nodes) => nodes.map((n) => n.dataset.name))
    expect(emptyStart === 0 && JSON.stringify(secondNames) === JSON.stringify(["recent-spare"]), `${name}: RL13a a second device starts with no Recent part and shows only what it opened`, `at start ${emptyStart} parts, then ${showNames(secondNames)}`)
    await other.close()
  } finally {
    await second.close()
  }
  const firstAfter = await names()
  expect(JSON.stringify(firstBefore) === JSON.stringify(firstAfter) && !firstAfter.includes("recent-spare"), `${name}: RL13b the first device keeps its own list`, `${showNames(firstAfter)}`)
  expect(problems2.length === 0, `${name}: RL13c the second device has no page error`, problems2.join(" | "))

  // RL14. A PDF that was deleted for good leaves the list at the next open.
  await page.evaluate(() => localStorage.setItem("x-pdf.recent", JSON.stringify(["gone-id", "another-gone-id"])))
  await reload()
  expect((await partCount()) === 0, `${name}: RL14 ids whose PDFs are gone show no Recent part`, `${await partCount()} parts`)
}
