import { mkdtempSync, rmSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { makeTestPdf } from "../packages/editor/make-test-pdf.mjs"
import { diagramRow, folderRow, makeMac, openApp, openFolders, sceneOf, startBridge, until } from "./check-editor-diagrams.mjs"
import { hexOf, mix, near, pixelOf, rgbOf } from "./check-editor-polish6-list.mjs"

// The list steps of unit 4.13 (Q-A 2:15.2, Q-A 2:16.5). `X_PDF_CHECK_ONLY=list-order` runs them alone.
// Each browser runs two windows: the iPad mini 5 (1024 x 736) and the M1 iPad (1590 x 1160).
// - LO-1 to LO-4: the color tags of a Mac folder and a project folder of the Diagrams part, the tint
//   block, the icon color, a reload and a second device (line 1).
// - LO-5 and LO-6: the step of one level is 44 px, in the list and in the Diagrams part (line 3).
// - LO-7 to LO-14: the drop line. A folder and a PDF go between two rows, with a finger, with the
//   pen and with the mouse. A line in another group moves the row there. A drop on the middle of a
//   folder moves the row inside. The order shows on a second device (line 2).
// - LO-15 and LO-16: a new folder in an ordered level goes at the end, and two devices that move at the
//   same time keep every row once.
// - LO-17: a folder cannot go into its own subtree by a line.
// - LS-0 to LS-6 (part 2, Q-A 2:17.2, Q-A 2:17.3): the sort button. The menu, each kind and Reverse order on
//   a level with folders, PDFs, a notebook and nested folders with dates (a probe sets the dates), Custom with
//   Reverse grey, the kind of each device after a reload, the drag that switches to Custom, and the button
//   with a finger, the pen and the mouse. The second device starts in Custom, so LO-7 to LO-15 see the synced order.
//
// All on throwaway data: the hub of check-editor.mjs, one fake Mac with its own bridge, and two
// contexts (two devices). The steps never read a real diagram.

const TAGS = { red: "#ff3b30", blue: "#007aff" }
const WINDOWS = [
  { width: 1024, height: 736 },
  { width: 1590, height: 1160 },
]
// WHY: the floating bar of the PDF view is on, like in the daily use. A drag in the list must not mind it.
const FLOATING = `if (!localStorage.getItem("x-pdf.floating-toolbar")) localStorage.setItem("x-pdf.floating-toolbar", JSON.stringify({ enabled: true, x: 0.5, y: 0.02 }))`
// WHY: the second device starts in the sort kind Custom, so it shows the synced order that the first device makes (unit 4.13, part 2).
// The first device keeps the default kind Name, so the first drag shows the switch to Custom.
const SORT_CUSTOM = `if (!localStorage.getItem("x-pdf.list-sort")) localStorage.setItem("x-pdf.list-sort", JSON.stringify({ kind: "custom", reverse: false }))`
// WHY: the sort steps need known dates. The probe gives the check the file list data (test-hooks.ts).
const PROBE = `window.__xPdfTest = { ...(window.__xPdfTest ?? {}), libraryProbe: true }`

const group = (title) => `.rows > .row.group[data-name="${title}"]`
const file = (title) => `.rows > .row.file[data-name="${title}"]`
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

// ---- Reading the list -------------------------------------------------------------

// The names of the rows of one kind inside one group, in the order of the list.
const kids = (page, parentSelector, kind) =>
  page.evaluate(
    ([parentSelector, kind]) => {
      const parent = document.querySelector(parentSelector)
      if (!parent) return null
      return [...document.querySelectorAll(`.rows > .row.${kind}[data-parent="${parent.dataset.groupId}"]`)].map((row) => row.dataset.name)
    },
    [parentSelector, kind],
  )

// The depth and the parent name of a row in the tree.
const placeOf = (page, selector) =>
  page.evaluate((selector) => {
    const row = document.querySelector(selector)
    if (!row) return null
    const parent = row.dataset.parent === "" ? null : document.querySelector(`.rows > .row.group[data-group-id="${row.dataset.parent}"]`)
    return { depth: Number(row.dataset.depth), parent: parent ? parent.dataset.name : "" }
  }, selector)

const indentOf = (page, selector) =>
  page.evaluate((selector) => {
    const node = document.querySelector(`${selector} .indent`)
    if (!node) return null
    return { width: node.getBoundingClientRect().width, rem: Number.parseFloat(getComputedStyle(document.documentElement).fontSize), background: getComputedStyle(node).backgroundSize }
  }, selector)

const look = (page, selector) =>
  page.evaluate((selector) => {
    const row = document.querySelector(selector)
    return row ? { tint: row.dataset.tint ?? null, from: row.dataset.tintFrom ?? null, tag: row.dataset.folderTag ?? null, dots: row.querySelectorAll(".tag-dot").length } : null
  }, selector)

// The color of an icon, as [r, g, b]. WHY a canvas: a browser writes colors in its own way.
const colorOf = (page, selector) =>
  page.evaluate((selector) => {
    const node = document.querySelector(selector)
    if (!node) return null
    const context = document.createElement("canvas").getContext("2d")
    context.fillStyle = "#000000"
    context.fillStyle = getComputedStyle(node).color
    context.fillRect(0, 0, 1, 1)
    return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3)
  }, selector)

// The sort button: the kind, the reverse flag and the box of the button.
const sortState = (page) =>
  page.evaluate(() => {
    const button = document.querySelector('.find-bar [data-action="sort"]')
    if (!button) return null
    const box = button.getBoundingClientRect()
    return { kind: button.dataset.kind, reverse: button.dataset.reverse, active: button.dataset.active, label: button.getAttribute("aria-label"), width: box.width, height: box.height, left: box.left }
  })

// The text of the message at the bottom, or null when it is hidden.
const toastText = (page) =>
  page.evaluate(() => {
    const box = document.getElementById("message")
    return box && !box.hidden ? box.textContent : null
  })

// WHY: the message hides after 8 s. A step that looks for "no message" hides the old one first.
const hideToast = (page) =>
  page.evaluate(() => {
    const box = document.getElementById("message")
    if (box) box.hidden = true
  })

// The state of the open sort menu: the items with their check marks, and the box of the menu.
const sortMenuNow = (page) =>
  page.evaluate(() => {
    const menu = document.querySelector(".menu")
    if (!menu) return null
    const box = menu.getBoundingClientRect()
    const items = [...menu.querySelectorAll(".menu-item")].map((item) => ({ item: item.dataset.item, checked: item.getAttribute("aria-checked") === "true" && item.querySelector(".menu-check") !== null, disabled: item.getAttribute("aria-disabled") === "true" }))
    return { items, box: { left: box.left, top: box.top, right: box.right, bottom: box.bottom }, view: { width: window.innerWidth, height: window.innerHeight } }
  })

// ---- Moving with a pointer --------------------------------------------------------

const fire = (page, kind, type, x, y) =>
  page.evaluate(
    ([kind, type, x, y]) => {
      const pen = kind === "pen"
      ;(document.elementFromPoint(x, y) ?? document.body).dispatchEvent(
        new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: pen ? 62 : 61, pointerType: kind, isPrimary: true, clientX: x, clientY: y, width: pen ? 1 : 40, height: pen ? 1 : 40, tiltX: pen ? 20 : 0, button: 0, buttons: type === "pointerup" ? 0 : 1 }),
      )
    },
    [kind, type, x, y],
  )

const centerOf = (page, selector) =>
  page.evaluate((selector) => {
    const box = document.querySelector(selector).getBoundingClientRect()
    return [box.left + Math.min(box.width / 2, 160), box.top + box.height / 2]
  }, selector)

// The point of a place between two rows: before a row, or after the last row of a level.
// It gives the point to aim at, the middle of the gap (where the line must show), and the left edge of the line.
// WHY the gap above a folder row: a folder row has 0.5rem of space above it, and that space counts as its top.
const slotAt = (page, { before, after, depth }) =>
  page.evaluate(
    ({ before, after, depth }) => {
      const rows = [...document.querySelectorAll(".rows > .row[data-parent]")]
      const contentLeft = rows[0].querySelector(".indent").getBoundingClientRect().left
      const nested = rows.find((row) => Number(row.dataset.depth) >= 1)
      // WHY a fallback: a list with no nested row gives no step to measure, and the step is 2.75 rem.
      const step = nested ? nested.querySelector(".indent").getBoundingClientRect().width / Number(nested.dataset.depth) : 2.75 * Number.parseFloat(getComputedStyle(document.documentElement).fontSize)
      const row = document.querySelector(before ?? after)
      const at = rows.indexOf(row)
      const box = row.getBoundingClientRect()
      const isGroup = row.classList.contains("group")
      let point
      let boundary
      if (before) {
        point = isGroup ? box.top - 3 : box.top + 4
        const previous = rows[at - 1]
        boundary = previous ? (previous.getBoundingClientRect().bottom + box.top) / 2 : box.top
      } else {
        point = box.bottom - 4
        const next = rows[at + 1]
        boundary = next ? (box.bottom + next.getBoundingClientRect().top) / 2 : box.bottom
      }
      return { point: [contentLeft + depth * step + 6, point], boundary, left: contentLeft + depth * step }
    },
    { before, after, depth },
  )

// The drop line now: its middle, its left edge and its width, or null when it is hidden.
const lineNow = (page) =>
  page.evaluate(() => {
    const line = document.querySelector(".tree .drop-line")
    if (!line || line.hidden) return null
    const box = line.getBoundingClientRect()
    return { middle: box.top + box.height / 2, left: box.left, width: box.width }
  })

// One drag in the list. `kind` is "touch" (a finger), "pen" or "mouse". `aim` gives the point after the
// press, because the "Top level" target shows only when the drag starts. `inside` runs before the lift.
async function dragRow(page, kind, fromSelector, aim, inside = null) {
  // WHY: a row within 40 px of an edge of the list starts the autoscroll of the drag (list-drag.ts, EDGE_PX).
  // The rows then move under the line while the check measures it. The full check has a long list, and the
  // taller search area of unit 4.13 part 3 pushed the PDFs to the bottom edge. So the check scrolls the middle
  // between the row and its target to the middle of the list first. `aim` only reads the rows, so it can run twice.
  const first = await aim()
  await page.evaluate(
    ([selector, y]) => {
      const tree = document.querySelector(".tree")
      const box = tree.getBoundingClientRect()
      const row = document.querySelector(selector).getBoundingClientRect()
      const from = row.top + row.height / 2
      tree.scrollTop += (from + y) / 2 - (box.top + box.height / 2)
    },
    [fromSelector, first[1]],
  )
  await page.waitForTimeout(100)
  const from = await centerOf(page, fromSelector)
  if (kind === "mouse") {
    await page.mouse.move(from[0], from[1])
    await page.mouse.down()
    await page.mouse.move(from[0] + 10, from[1] + 10, { steps: 3 })
  } else {
    await fire(page, kind, "pointerdown", from[0], from[1])
    await page.waitForTimeout(650)
  }
  const to = await aim()
  if (kind === "mouse") await page.mouse.move(to[0], to[1], { steps: 12 })
  else {
    for (let i = 1; i <= 12; i++) {
      await fire(page, kind, "pointermove", from[0] + ((to[0] - from[0]) * i) / 12, from[1] + ((to[1] - from[1]) * i) / 12)
      await page.waitForTimeout(16)
    }
  }
  await page.waitForTimeout(150)
  const seen = inside ? await inside() : null
  if (kind === "mouse") await page.mouse.up()
  else await fire(page, kind, "pointerup", to[0], to[1])
  await page.waitForTimeout(200)
  return seen
}

// ---- The check --------------------------------------------------------------------

export async function checkListOrder(name, browser, ctx) {
  const { expect, base, hubHttp, hubWs, shotFile, kit } = ctx
  const { answerAsk, rowMenu } = kit
  const problems = []
  const home = mkdtempSync(path.join(os.tmpdir(), "x-pdf-check-list-order-"))
  const bridges = []
  const contexts = []
  const mac = `MacLO${name}`
  try {
    // A fake Mac with two projects. The bridge puts its diagrams in the room of the hub.
    const scene = (title) => ({ title, version: 1, scene: sceneOf([]) })
    makeMac(mac, home, { "lo-one": { "one-a": scene("One A"), "one-b": scene("One B") }, "lo-two": { "two-a": scene("Two A") } })
    bridges.push(await startBridge(mac, path.join(home, mac, "git_repo"), hubHttp, hubWs))
    expect(true, `${name}: LO-0 a fake Mac with two projects and a bridge run`)

    for (const size of WINDOWS) {
      const sizeText = `${size.width}x${size.height}`
      const tag = `${name.slice(0, 2)}${size.width}`
      let shotNumber = 0
      const shot = async (page, label) => {
        shotNumber += 1
        const file = shotFile(`list-order-${String(shotNumber).padStart(2, "0")}-${label}-${sizeText}`)
        await page.screenshot({ path: file })
        console.log(`      screenshot ${file}`)
      }
      const newPage = async (label, start = "") => {
        const context = await browser.newContext({ ignoreHTTPSErrors: true, hasTouch: true, viewport: size })
        await context.addInitScript(FLOATING)
        await context.addInitScript(PROBE)
        if (start) await context.addInitScript(start)
        contexts.push(context)
        return openApp(context, base, `${label}${sizeText}`, problems)
      }
      const a = await newPage("A")
      const b = await newPage("B", SORT_CUSTOM)
      const select = async (page, selector) => {
        if (!(await page.locator(`${selector}.selected`).count())) await page.click(`${selector} .row-main`)
        await page.waitForSelector(`${selector}.selected`)
        if ((await page.getAttribute(`${selector} .row-main`, "aria-expanded")) !== "true") throw new Error(`${selector} is selected but closed`)
      }
      const waitKids = async (page, parent, kind, want, what) => {
        let last = null
        await until(
          async () => {
            last = await kids(page, parent, kind)
            return same(last, want)
          },
          `${what} (want ${want.join(",")})`,
          20_000,
        ).catch((error) => {
          throw new Error(`${error.message}, got ${JSON.stringify(last)}`)
        })
      }
      const addPdf = async (page, title) => {
        await page.setInputFiles("input.file-input", { name: `${title}.pdf`, mimeType: "application/pdf", buffer: makeTestPdf({ pages: [{ lines: [title, "Some text on the page"] }] }) })
        await page.waitForSelector(file(title), { timeout: 20_000 })
      }
      const newGroup = async (page, title) => {
        await page.click('[data-action="new-group"]')
        await answerAsk(page, title)
        await page.waitForSelector(group(title))
      }
      const newSub = async (page, parent, title) => {
        await rowMenu(page, parent, "New subgroup")
        await answerAsk(page, title)
        if ((await page.getAttribute(`${parent} .row-main`, "aria-expanded")) !== "true") await page.click(`${parent} .row-main`)
        await page.waitForSelector(group(title))
      }
      const fold = async (page) => {
        if ((await page.getAttribute('[data-action="diagrams-fold"]', "aria-expanded")) === "true") await page.click('[data-action="diagrams-fold"]')
        await page.waitForSelector('.diagrams[data-folded="true"]')
      }

      // ---- Line 1: color tags on the folders of the Diagrams part -------------------
      await a.waitForSelector(folderRow("mac", mac), { timeout: 30_000 })
      for (const page of [a, b]) {
        await openFolders(page, mac, "lo-one")
        await openFolders(page, mac, "lo-two")
        await page.waitForSelector(diagramRow("One A"), { timeout: 20_000 })
        await page.waitForSelector(diagramRow("Two A"), { timeout: 20_000 })
      }
      const macRow = folderRow("mac", mac)
      const oneRow = folderRow("project", "lo-one")
      const twoRow = folderRow("project", "lo-two")
      const diagrams = ["One A", "One B", "Two A"]
      const tagFolder = async (page, selector, color) => {
        await rowMenu(page, selector, "Color tags")
        await page.waitForSelector(`.menu [data-item="tag-${color}"]`)
        const colors = await page.locator(".menu .menu-item").count()
        await page.click(`.menu [data-item="tag-${color}"]`)
        await page.click(".list-title")
        return colors
      }
      const surface = rgbOf(await hexOf(a, "--surface"))
      const share = Number.parseInt(await hexOf(a, "--tint-mix"), 10) / 100
      const redIcon = rgbOf(await hexOf(a, "--tag-icon-red"))
      const blueIcon = rgbOf(await hexOf(a, "--tag-icon-blue"))
      const plainIcon = rgbOf(await hexOf(a, "--icon"))
      const tinted = async (page, selector, color, own) => {
        const info = await look(page, selector)
        return info !== null && info.tint === color && (own ? info.from === null : info.from === "folder") && near(await pixelOf(page, selector), mix(rgbOf(TAGS[color]), surface, share))
      }
      const plain = async (page, selector) => {
        const info = await look(page, selector)
        const got = await pixelOf(page, selector)
        return info !== null && info.tint === null && info.tag === null && got !== null && got[3] === 0
      }

      // LO-1: the "..." menu of a Mac folder has the 7 colors. A red tag tints the Mac folder and every row inside.
      const colors = await tagFolder(a, macRow, "red")
      await until(async () => (await look(a, macRow))?.tint === "red", "the Mac folder shows the red tint", 10_000)
      const redWhole = []
      for (const selector of [oneRow, twoRow, ...diagrams.map(diagramRow)]) redWhole.push(await tinted(a, selector, "red", false))
      const macLook = await look(a, macRow)
      const macIcon = await colorOf(a, `${macRow} .row-icon`)
      expect(colors === 7 && (await tinted(a, macRow, "red", true)) && redWhole.every(Boolean) && macLook.tag === "red" && macLook.dots === 1, `${name}: LO-1 a Mac folder of the Diagrams part has the menu with 7 colors, and a red tag tints it and every row inside (${sizeText})`, JSON.stringify({ colors, redWhole, macLook }))
      expect(near(macIcon, redIcon, 1) && near(await colorOf(a, `${oneRow} .row-icon`), plainIcon, 1), `${name}: LO-1 the tagged Mac folder icon takes the red icon color, an untagged project folder icon stays blue (${sizeText})`, JSON.stringify({ macIcon, redIcon, plainIcon }))

      // LO-2: a blue tag on a project folder shows its own tint and tints its diagrams. The other project keeps the red block.
      await tagFolder(a, oneRow, "blue")
      await until(async () => (await look(a, oneRow))?.tint === "blue", "the project folder shows the blue tint", 10_000)
      const blueRows = [await tinted(a, oneRow, "blue", true), await tinted(a, diagramRow("One A"), "blue", false), await tinted(a, diagramRow("One B"), "blue", false)]
      const redRows = [await tinted(a, macRow, "red", true), await tinted(a, twoRow, "red", false), await tinted(a, diagramRow("Two A"), "red", false)]
      const oneIcon = await colorOf(a, `${oneRow} .row-icon`)
      expect(blueRows.every(Boolean) && redRows.every(Boolean) && near(oneIcon, blueIcon, 1), `${name}: LO-2 a project folder with its own blue tag tints its diagrams blue, and the rest of the red block stays red (${sizeText})`, JSON.stringify({ blueRows, redRows, oneIcon, blueIcon }))
      await shot(a, "diagram-folder-tags")

      // LO-3: a second device shows the same tags, and a reload keeps them.
      await until(async () => (await look(b, macRow))?.tint === "red" && (await look(b, oneRow))?.tint === "blue", "the second device shows the tags", 20_000)
      const second = [await tinted(b, macRow, "red", true), await tinted(b, oneRow, "blue", true), await tinted(b, diagramRow("One A"), "blue", false), await tinted(b, twoRow, "red", false)]
      expect(second.every(Boolean), `${name}: LO-3 a second device shows the tags of the Diagrams folders through the hub (${sizeText})`, JSON.stringify(second))
      await b.reload()
      await b.waitForSelector("body[data-ready='1']", { timeout: 20_000 })
      await openFolders(b, mac, "lo-one")
      await until(async () => (await look(b, oneRow))?.tint === "blue", "the tags are here after a reload", 20_000)
      expect((await tinted(b, macRow, "red", true)) && (await tinted(b, oneRow, "blue", true)), `${name}: LO-3 the tags stay after a reload (${sizeText})`)
      await shot(b, "diagram-folder-tags-second-device")

      // LO-4: a tap on the same color takes the tag off, on both devices.
      await tagFolder(a, macRow, "red")
      await tagFolder(a, oneRow, "blue")
      await until(async () => (await a.locator(".diagrams [data-tint]").count()) === 0 && (await b.locator(".diagrams [data-tint]").count()) === 0, "no tint is left in the Diagrams part", 20_000)
      expect((await plain(a, macRow)) && (await plain(b, oneRow)) && (await plain(b, diagramRow("One A"))), `${name}: LO-4 taking the tags off clears the tint and the icon color on both devices (${sizeText})`)

      // ---- Line 3: the step of a level ------------------------------------------------
      const stepOk = (found, levels) => found !== null && Math.abs(found.width - levels * 2.75 * found.rem) < 0.6 && found.background.includes(`${2.75 * found.rem}px`)
      const projectStep = await indentOf(a, oneRow)
      const diagramStep = await indentOf(a, diagramRow("One A"))
      expect(stepOk(projectStep, 1) && stepOk(diagramStep, 2), `${name}: LO-5 in the Diagrams part a project folder steps 44 px and a diagram steps 88 px (${sizeText})`, JSON.stringify({ projectStep, diagramStep }))

      // ---- Line 2: the order of folders ----------------------------------------------
      for (const page of [a, b]) await fold(page)
      const folders = `LOa ${tag}`
      const folderBox = group(folders)
      await newGroup(a, folders)
      for (const title of ["Delta", "Alpha", "Charlie", "Bravo"]) await newSub(a, folderBox, title)
      await select(b, folderBox)
      const unordered = await kids(a, folderBox, "group")
      expect(same(unordered, ["Alpha", "Bravo", "Charlie", "Delta"]), `${name}: LO-6 a level that nobody moved keeps the name order (${sizeText})`, JSON.stringify(unordered))
      const subStep = await indentOf(a, group("Alpha"))
      expect(stepOk(subStep, 1), `${name}: LO-6 a folder in a folder steps 44 px (${sizeText})`, JSON.stringify(subStep))
      await waitKids(b, folderBox, "group", ["Alpha", "Bravo", "Charlie", "Delta"], "the second device shows the four folders")

      // LO-7: a finger drags Delta between Alpha and Bravo. The first device is in the default kind Name,
      // so this drag also switches it to Custom with a message (Q-A 2:17.3 line 4, line 5).
      const startKinds = [await sortState(a), await sortState(b)]
      let target = null
      const lineCheck = async (page, want, label) => {
        const line = await lineNow(page)
        return line !== null && Math.abs(line.middle - want.boundary) <= 6 && Math.abs(line.left - want.left) <= 4 && line.width > 40 ? null : `${label}: ${JSON.stringify({ line, want })}`
      }
      let lineFault = "no line"
      await dragRow(
        a,
        "touch",
        group("Delta"),
        async () => {
          target = await slotAt(a, { before: group("Bravo"), depth: 1 })
          return target.point
        },
        async () => {
          lineFault = await lineCheck(a, target, "before Bravo")
          await shot(a, "drop-line-folder-finger")
        },
      )
      const afterFirst = await kids(a, folderBox, "group")
      expect(lineFault === null && same(afterFirst, ["Alpha", "Delta", "Bravo", "Charlie"]), `${name}: LO-7 a finger drags a folder between two folders: the line shows at the gap and the drop puts it there (${sizeText})`, `${lineFault ?? "line ok"} ${JSON.stringify(afterFirst)}`)
      await waitKids(b, folderBox, "group", ["Alpha", "Delta", "Bravo", "Charlie"], "the second device shows the new order")
      expect(true, `${name}: LO-7 the second device shows the same order of folders (${sizeText})`)
      const switched = await sortState(a)
      expect(startKinds[0]?.kind === "name" && startKinds[1]?.kind === "custom" && switched?.kind === "custom" && (await toastText(a)) === "Sort: Custom", `${name}: LO-7 the first drag in the default kind Name switches the list to Custom and shows the message "Sort: Custom" (${sizeText})`, JSON.stringify({ startKinds, switched, toast: await toastText(a) }))

      // LO-8: the pen drags Alpha to the end of the level.
      await dragRow(
        a,
        "pen",
        group("Alpha"),
        async () => {
          target = await slotAt(a, { after: group("Charlie"), depth: 1 })
          return target.point
        },
        async () => {
          lineFault = await lineCheck(a, target, "after Charlie")
        },
      )
      const afterPen = await kids(a, folderBox, "group")
      expect(lineFault === null && same(afterPen, ["Delta", "Bravo", "Charlie", "Alpha"]), `${name}: LO-8 the pen drags a folder to the end of its level (${sizeText})`, `${lineFault ?? "line ok"} ${JSON.stringify(afterPen)}`)
      await waitKids(b, folderBox, "group", ["Delta", "Bravo", "Charlie", "Alpha"], "the second device shows the pen move")

      // LO-9: a new folder in an ordered level goes at the end, not by its name.
      await newSub(a, folderBox, "Aardvark")
      await waitKids(a, folderBox, "group", ["Delta", "Bravo", "Charlie", "Alpha", "Aardvark"], "the new folder is at the end")
      await waitKids(b, folderBox, "group", ["Delta", "Bravo", "Charlie", "Alpha", "Aardvark"], "the second device has the new folder at the end")
      expect(true, `${name}: LO-9 a new folder in an ordered level goes at the end, on both devices (${sizeText})`)

      // LO-10: the mouse drags the new folder to the top.
      await dragRow(
        a,
        "mouse",
        group("Aardvark"),
        async () => {
          target = await slotAt(a, { before: group("Delta"), depth: 1 })
          return target.point
        },
        async () => {
          lineFault = await lineCheck(a, target, "before Delta")
        },
      )
      await waitKids(a, folderBox, "group", ["Aardvark", "Delta", "Bravo", "Charlie", "Alpha"], "the mouse move shows")
      await waitKids(b, folderBox, "group", ["Aardvark", "Delta", "Bravo", "Charlie", "Alpha"], "the second device shows the mouse move")
      expect(lineFault === null, `${name}: LO-10 the mouse drags a folder to the top of its level, the line shows at the top (${sizeText})`, lineFault ?? "line ok")
      await a.reload()
      await a.waitForSelector("body[data-ready='1']", { timeout: 20_000 })
      await fold(a)
      await waitKids(a, folderBox, "group", ["Aardvark", "Delta", "Bravo", "Charlie", "Alpha"], "the order stays after a reload")
      expect(true, `${name}: LO-10 the order stays after a reload (${sizeText})`)

      // LO-15: two devices move a folder at the same time. Every folder stays once, and both show the same order.
      await Promise.all([
        dragRow(a, "touch", group("Alpha"), async () => (await slotAt(a, { before: group("Aardvark"), depth: 1 })).point),
        dragRow(b, "pen", group("Bravo"), async () => (await slotAt(b, { after: group("Alpha"), depth: 1 })).point),
      ])
      await until(async () => same(await kids(a, folderBox, "group"), await kids(b, folderBox, "group")), "both devices show the same order", 20_000)
      const merged = await kids(a, folderBox, "group")
      expect(merged.length === 5 && new Set(merged).size === 5 && same([...merged].sort(), ["Aardvark", "Alpha", "Bravo", "Charlie", "Delta"]), `${name}: LO-15 two devices that move at the same time keep every folder once and show the same order (${sizeText})`, JSON.stringify(merged))
      await shot(a, "after-two-moves")

      // LO-17: a folder cannot go into its own subtree. The drop does nothing.
      await newSub(a, group("Delta"), "Inside")
      await waitKids(a, group("Delta"), "group", ["Inside"], "the folder Inside exists")
      const before17 = await kids(a, folderBox, "group")
      let ownLine = "unset"
      await dragRow(
        a,
        "mouse",
        group("Delta"),
        async () => {
          const spot = await slotAt(a, { before: group("Inside"), depth: 2 })
          return spot.point
        },
        async () => {
          ownLine = await lineNow(a)
        },
      )
      const insideNow = await placeOf(a, group("Inside"))
      expect(ownLine === null && same(await kids(a, folderBox, "group"), before17) && insideNow?.parent === "Delta", `${name}: LO-17 a folder cannot go into its own subtree: no line shows and the drop changes nothing (${sizeText})`, JSON.stringify({ ownLine, insideNow }))

      // ---- Line 2: the order of PDFs, a line in another group, a drop in the middle ----
      // WHY close the first folder: the rows of the next test must be in view, also at 1024 x 736.
      await select(a, folderBox)
      await a.click(`${folderBox} .row-main`)
      const pdfs = `LOb ${tag}`
      const pdfBox = group(pdfs)
      await newGroup(a, pdfs)
      await newSub(a, pdfBox, "Into")
      await select(a, group("Into"))
      await addPdf(a, "p-in")
      await select(a, pdfBox)
      for (const title of ["p-a", "p-b", "p-c"]) await addPdf(a, title)
      await waitKids(a, pdfBox, "file", ["p-a", "p-b", "p-c"], "the three PDFs are in the folder")
      await select(b, pdfBox)
      await waitKids(b, pdfBox, "file", ["p-a", "p-b", "p-c"], "the second device shows the three PDFs")
      const deep = await indentOf(a, file("p-in"))
      expect(stepOk(deep, 2) && same(await kids(a, pdfBox, "file"), ["p-a", "p-b", "p-c"]), `${name}: LO-6 a PDF two folders deep steps 88 px, and PDFs that nobody moved keep the name order (${sizeText})`, JSON.stringify(deep))

      // LO-11: the pen drags p-c between p-a and p-b.
      await dragRow(
        a,
        "pen",
        file("p-c"),
        async () => {
          target = await slotAt(a, { before: file("p-b"), depth: 1 })
          return target.point
        },
        async () => {
          lineFault = await lineCheck(a, target, "before p-b")
          await shot(a, "drop-line-pdf-pen")
        },
      )
      await waitKids(a, pdfBox, "file", ["p-a", "p-c", "p-b"], "the PDF moved between two PDFs")
      await waitKids(b, pdfBox, "file", ["p-a", "p-c", "p-b"], "the second device shows the PDF order")
      expect(lineFault === null, `${name}: LO-11 the pen drags a PDF between two PDFs, the line shows at the gap, and the second device shows the order (${sizeText})`, lineFault ?? "line ok")

      // LO-12: a finger drags p-b to a line in another group (two steps deep). The PDF goes there.
      await dragRow(
        a,
        "touch",
        file("p-b"),
        async () => {
          target = await slotAt(a, { before: file("p-in"), depth: 2 })
          return target.point
        },
        async () => {
          lineFault = await lineCheck(a, target, "before p-in")
          await shot(a, "drop-line-other-group-finger")
        },
      )
      await waitKids(a, group("Into"), "file", ["p-b", "p-in"], "the PDF is in the other group, before p-in")
      // WHY a tap: the open state of a folder is per device, and a closed folder draws no rows.
      await select(b, group("Into"))
      await waitKids(b, group("Into"), "file", ["p-b", "p-in"], "the second device shows the PDF in the other group")
      const movedPlace = await placeOf(a, file("p-b"))
      expect(lineFault === null && movedPlace?.depth === 2 && movedPlace?.parent === "Into" && same(await kids(a, pdfBox, "file"), ["p-a", "p-c"]), `${name}: LO-12 a finger drops a PDF on a line in another group, and the PDF goes into that group at that place (${sizeText})`, JSON.stringify({ lineFault, movedPlace }))

      // LO-13: a drop on the middle of a folder still moves the PDF inside, with the mouse.
      await dragRow(a, "mouse", file("p-c"), () => centerOf(a, group("Into")))
      await until(async () => (await kids(a, group("Into"), "file")).includes("p-c"), "p-c is inside Into", 15_000)
      await until(async () => (await kids(b, group("Into"), "file")).includes("p-c"), "the second device has p-c inside Into", 20_000)
      const insidePlace = await placeOf(a, file("p-c"))
      expect(insidePlace?.parent === "Into" && same(await kids(a, pdfBox, "file"), ["p-a"]), `${name}: LO-13 a drop on the middle of a folder still moves the PDF inside (${sizeText})`, JSON.stringify(insidePlace))
      await shot(a, "after-drop-inside")

      // LO-14: no PDF is lost or doubled.
      const counts = {}
      for (const title of ["p-a", "p-b", "p-c", "p-in"]) counts[title] = await a.locator(file(title)).count()
      expect(Object.values(counts).every((count) => count === 1), `${name}: LO-14 after the moves every PDF is in the list once (${sizeText})`, JSON.stringify(counts))

      // ---- Clean up, so that the next window starts with an empty list ----
      // WHY this order: "Delete" on a folder moves its PDFs and subfolders to the folder above. Each
      // folder goes first, then its children are at the top level, in view. The PDFs go to the Trash last.
      for (const title of [folders, pdfs, "Aardvark", "Alpha", "Bravo", "Charlie", "Delta", "Inside", "Into"]) {
        await rowMenu(a, group(title), "Delete")
        await answerAsk(a)
        await a.waitForSelector(group(title), { state: "detached", timeout: 15_000 })
      }
      for (const title of ["p-a", "p-b", "p-c", "p-in"]) {
        await rowMenu(a, file(title), "Delete")
        await a.waitForSelector(file(title), { state: "detached", timeout: 15_000 })
      }
      const mine = [folders, pdfs, "Aardvark", "Alpha", "Bravo", "Charlie", "Delta", "Inside", "Into", "p-a", "p-b", "p-c", "p-in"].map((title) => `.rows > .row[data-name="${title}"]`).join(", ")
      await until(async () => (await b.locator(mine).count()) === 0, "the second device has no test row", 20_000)

      // ---- Part 2: the sort button (Q-A 2:17.2, Q-A 2:17.3) ---------------------------
      // The data: a notebook and three PDFs at the top level, four folders (one empty, one with two
      // subfolders), and known dates. Names, dates (day numbers) and the sort of each kind:
      //   files   Beta added 3 | Omega added 1 changed 6 | Sigma added 2 changed 4 | Kappa book (notebook) added 5
      //   folders Empty (no PDF) | Kiwi (k-a added 2 changed 4 in Kiwi-a, k-b added 1 changed 9 in Kiwi-b)
      //           Mango (m-1 added 7) | Plum (pl-1 added 8)
      const T = (day) => 1_700_000_000_000 + day * 86_400_000
      const setDates = (page, title, added, changed) =>
        page.evaluate(
          ([title, added, changed]) => {
            const library = window.__xPdfLibrary
            if (!library) throw new Error("the library probe is off")
            for (const [, entry] of library.files) {
              if (typeof entry.get("trashedAt") === "number" || ![title, `${title}.pdf`].includes(entry.get("name"))) continue
              library.doc.transact(() => {
                entry.set("addedAt", added)
                if (changed === null) entry.delete("changedAt")
                else entry.set("changedAt", changed)
              })
              return true
            }
            return false
          },
          [title, added, changed],
        )
      // WHY a loop: a tap on a closed folder selects and opens it, and a tap on the open selected folder closes it.
      const openGroup = async (page, selector, want) => {
        for (let i = 0; i < 3; i++) {
          if ((await page.getAttribute(`${selector} .row-main`, "aria-expanded")) === String(want)) return
          await page.click(`${selector} .row-main`)
          await page.waitForTimeout(150)
        }
        throw new Error(`${selector} did not ${want ? "open" : "close"}`)
      }
      const sortButton = '.find-bar [data-action="sort"]'
      const openSort = async (page) => {
        await page.click(sortButton)
        await page.waitForSelector(".menu")
      }
      const pickSort = async (page, item) => {
        await openSort(page)
        await page.click(`.menu [data-item="${item}"]`)
        await page.waitForSelector(".menu", { state: "detached" })
      }
      // WHY one folder for all the sort rows: in the full run the hub holds the PDFs of earlier steps at the top level.
      // The sort rows are the only rows of their folder, so each level reads the same in every run.
      const box = `LS ${tag}`
      const boxSel = group(box)
      const seen = async (page) => ({ groups: (await kids(page, boxSel, "group")) ?? [], files: (await kids(page, boxSel, "file")) ?? [], kiwi: (await kids(page, group("Kiwi"), "group")) ?? [] })
      // WHY: the sort changes the place of the folder in the list. The steps and the pictures need its rows in view.
      const focusBox = (page) =>
        page.evaluate((selector) => {
          const row = document.querySelector(selector)
          const tree = document.querySelector(".tree")
          if (row && tree) tree.scrollTop += row.getBoundingClientRect().top - tree.getBoundingClientRect().top
        }, boxSel)

      await newGroup(a, box)
      await select(a, boxSel)
      await a.click('[data-action="new-notebook"]')
      await a.waitForSelector(".notebook-dialog[open]")
      await a.fill(".notebook-dialog .ask-input", "Kappa book")
      await a.click('.notebook-dialog [data-action="ok"]')
      await a.waitForSelector(file("Kappa book"))
      for (const title of ["Beta", "Omega", "Sigma"]) await addPdf(a, title)
      for (const title of ["Empty", "Kiwi", "Mango", "Plum"]) await newSub(a, boxSel, title)
      await newSub(a, group("Kiwi"), "Kiwi-a")
      await newSub(a, group("Kiwi"), "Kiwi-b")
      for (const [parent, title] of [["Kiwi-a", "k-a"], ["Kiwi-b", "k-b"], ["Mango", "m-1"], ["Plum", "pl-1"]]) {
        await select(a, group(parent))
        await addPdf(a, title)
      }
      const dates = { Beta: [3, null], Omega: [1, 6], Sigma: [2, 4], "Kappa book": [5, null], "k-a": [2, 4], "k-b": [1, 9], "m-1": [7, null], "pl-1": [8, null] }
      const done = []
      for (const [title, [added, changed]] of Object.entries(dates)) done.push(await setDates(a, title, T(added), changed === null ? null : T(changed)))
      for (const parent of ["Kiwi-a", "Kiwi-b", "Mango", "Plum"]) await openGroup(a, group(parent), false)
      await openGroup(a, group("Kiwi"), true)
      await select(b, boxSel)
      await until(async () => (await seen(b)).files.length === 4 && (await seen(b)).groups.length === 4, "the second device shows the sort data", 20_000)
      const NAME = { groups: ["Empty", "Kiwi", "Mango", "Plum"], files: ["Beta", "Kappa book", "Omega", "Sigma"], kiwi: ["Kiwi-a", "Kiwi-b"] }
      const built = await seen(a)
      expect(done.every(Boolean) && same(built, NAME), `${name}: LS-0 the sort data is here: a notebook, three PDFs, four folders, two subfolders and known dates (${sizeText})`, JSON.stringify({ done, built }))

      // LS-1: the default kind is Name. The button sits in the file list bar next to the color dots, 44 px high.
      // The menu has the 5 kinds and "Reverse order", and it stays inside the window.
      // WHY a reload without the saved kind: the drags of LO-7 to LO-17 switched this device to Custom.
      await a.evaluate(() => localStorage.removeItem("x-pdf.list-sort"))
      await a.reload()
      await a.waitForSelector("body[data-ready='1']", { timeout: 20_000 })
      await fold(a)
      await until(async () => (await sortState(a)) !== null && (await seen(a)).files.length === 4, "the list is back with the default kind", 20_000)
      const first = await sortState(a)
      const place = await a.evaluate(() => {
        const filter = document.querySelector(".find-bar .tag-filter").getBoundingClientRect()
        const button = document.querySelector('.find-bar [data-action="sort"]').getBoundingClientRect()
        return { sameRow: Math.abs(button.top + button.height / 2 - (filter.top + filter.height / 2)) < 24, after: button.left >= filter.right - 1 }
      })
      await openSort(a)
      const menu = await sortMenuNow(a)
      await shot(a, "sort-menu")
      await a.click(".list-title")
      const items = menu.items.map((item) => item.item)
      const marked = menu.items.filter((item) => item.checked).map((item) => item.item)
      const inside = menu.box.left >= 0 && menu.box.top >= 0 && menu.box.right <= menu.view.width && menu.box.bottom <= menu.view.height
      expect(first?.kind === "name" && first.reverse === "false" && first.active === "false" && first.width >= 44 && first.height >= 44 && place.sameRow && place.after, `${name}: LS-1 the sort button is in the list bar after the color dots, 44 px at least, and the default kind is Name (${sizeText})`, JSON.stringify({ first, place }))
      expect(same(items, ["sort-name", "sort-changed", "sort-added", "sort-type", "sort-custom", "sort-reverse"]) && same(marked, ["sort-name"]) && menu.items.every((item) => !item.disabled) && inside, `${name}: LS-1 the menu has the 5 kinds and "Reverse order", a check mark on Name only, and it stays inside the window (${sizeText})`, JSON.stringify(menu))

      // LS-2: each kind and its reverse sort the folders and the PDFs of the top level, and the folders of a level below.
      // Folders stay above PDFs. A folder takes the newest date of the PDFs inside, at any depth. An empty folder is last.
      const KINDS = [
        { kind: "changed", forward: { groups: ["Kiwi", "Plum", "Mango", "Empty"], files: ["Omega", "Kappa book", "Sigma", "Beta"], kiwi: ["Kiwi-b", "Kiwi-a"] }, reverse: { groups: ["Mango", "Plum", "Kiwi", "Empty"], files: ["Beta", "Sigma", "Kappa book", "Omega"], kiwi: ["Kiwi-a", "Kiwi-b"] } },
        { kind: "added", forward: { groups: ["Plum", "Mango", "Kiwi", "Empty"], files: ["Kappa book", "Beta", "Sigma", "Omega"], kiwi: ["Kiwi-a", "Kiwi-b"] }, reverse: { groups: ["Kiwi", "Mango", "Plum", "Empty"], files: ["Omega", "Sigma", "Beta", "Kappa book"], kiwi: ["Kiwi-b", "Kiwi-a"] } },
        { kind: "type", forward: { groups: ["Empty", "Kiwi", "Mango", "Plum"], files: ["Kappa book", "Beta", "Omega", "Sigma"], kiwi: ["Kiwi-a", "Kiwi-b"] }, reverse: { groups: ["Empty", "Kiwi", "Mango", "Plum"], files: ["Beta", "Omega", "Sigma", "Kappa book"], kiwi: ["Kiwi-a", "Kiwi-b"] } },
        { kind: "name", forward: NAME, reverse: { groups: ["Plum", "Mango", "Kiwi", "Empty"], files: ["Sigma", "Omega", "Kappa book", "Beta"], kiwi: ["Kiwi-b", "Kiwi-a"] } },
      ]
      for (const { kind, forward } of KINDS) {
        await pickSort(a, `sort-${kind}`)
        const got = await seen(a)
        const state = await sortState(a)
        expect(state?.kind === kind && state.reverse === "false" && same(got, forward), `${name}: LS-2 the kind ${kind} sorts the folders, the PDFs and a level below (${sizeText})`, JSON.stringify({ state, got, want: forward }))
        if (kind === "changed" || kind === "added" || kind === "type") {
          await focusBox(a)
          await shot(a, `sort-${kind}`)
        }
      }
      await pickSort(a, "sort-reverse")
      for (const { kind, reverse } of KINDS) {
        await pickSort(a, `sort-${kind}`)
        const got = await seen(a)
        const state = await sortState(a)
        expect(state?.kind === kind && state.reverse === "true" && same(got, reverse), `${name}: LS-2 the kind ${kind} with Reverse order flips the rule, folders stay above PDFs, an empty folder stays last (${sizeText})`, JSON.stringify({ state, got, want: reverse }))
        if (kind === "changed") {
          await focusBox(a)
          await shot(a, "sort-reverse")
        }
      }

      // LS-3: Custom clears Reverse and greys the line. A tap on it does nothing and the menu stays open.
      await pickSort(a, "sort-custom")
      await openSort(a)
      const grey = await sortMenuNow(a)
      // WHY force: the line is grey (aria-disabled), and the tap must still reach it.
      await a.click('.menu [data-item="sort-reverse"]', { force: true })
      const stillOpen = (await a.locator(".menu").count()) === 1
      await a.click(".list-title")
      const custom = await sortState(a)
      expect(custom?.kind === "custom" && custom.reverse === "false" && grey.items.find((item) => item.item === "sort-reverse")?.disabled === true && grey.items.filter((item) => item.checked).map((item) => item.item).join() === "sort-custom" && stillOpen && same(await seen(a), NAME), `${name}: LS-3 Custom clears Reverse, greys the line, a tap on it does nothing, and a level that nobody moved keeps the name order (${sizeText})`, JSON.stringify({ custom, grey, stillOpen }))

      // LS-4: each device keeps its own kind. A reload keeps it. The second device (Custom) does not follow the first.
      await pickSort(a, "sort-added")
      await pickSort(a, "sort-reverse")
      await a.reload()
      await a.waitForSelector("body[data-ready='1']", { timeout: 20_000 })
      await fold(a)
      await until(async () => (await sortState(a)) !== null && (await seen(a)).files.length === 4, "the list is back after the reload", 20_000)
      const reloaded = await sortState(a)
      const reloadedRows = await seen(a)
      const secondKind = await sortState(b)
      expect(reloaded?.kind === "added" && reloaded.reverse === "true" && same(reloadedRows.files, KINDS[1].reverse.files) && same(reloadedRows.groups, KINDS[1].reverse.groups), `${name}: LS-4 a reload keeps the kind and Reverse of the device (${sizeText})`, JSON.stringify({ reloaded, reloadedRows }))
      expect(secondKind?.kind === "custom" && same((await seen(b)).files, NAME.files), `${name}: LS-4 the second device keeps its own kind while the first device changes it (${sizeText})`, JSON.stringify({ secondKind, files: (await seen(b)).files }))
      await pickSort(b, "sort-changed")
      await b.reload()
      await b.waitForSelector("body[data-ready='1']", { timeout: 20_000 })
      await select(b, boxSel).catch(() => undefined)
      await until(async () => (await seen(b)).files.length === 4, "the second device is back after the reload", 20_000)
      const secondAfter = await sortState(b)
      expect(secondAfter?.kind === "changed" && secondAfter.reverse === "false" && same((await seen(b)).files, KINDS[0].forward.files) && (await sortState(a))?.kind === "added", `${name}: LS-4 each device keeps its own choice after a reload (${sizeText})`, JSON.stringify({ secondAfter, first: await sortState(a) }))

      // LS-5: a drag between two rows in another kind switches to Custom with a message, and the drop goes where the line was.
      // WHY close Kiwi: the rows of the drag must be in view at 1024 x 736.
      await pickSort(a, "sort-changed")
      await pickSort(a, "sort-reverse")
      await openGroup(a, group("Kiwi"), false)
      await focusBox(a)
      await hideToast(a)
      const beforeDrag = await seen(a)
      let dragFault = "no line"
      await dragRow(
        a,
        "touch",
        file("Sigma"),
        async () => {
          target = await slotAt(a, { before: file("Omega"), depth: 1 })
          return target.point
        },
        async () => {
          dragFault = await lineCheck(a, target, "before Omega")
        },
      )
      const afterDrag = await seen(a)
      const stateDrag = await sortState(a)
      const toast = await toastText(a)
      await focusBox(a)
      await shot(a, "sort-toast")
      expect(same(beforeDrag.files, KINDS[0].forward.files) && dragFault === null && stateDrag?.kind === "custom" && stateDrag.reverse === "false" && toast === "Sort: Custom" && same(afterDrag.files, ["Sigma", "Omega", "Kappa book", "Beta"]) && same(afterDrag.groups, KINDS[0].forward.groups), `${name}: LS-5 a finger drag between two rows in the kind Date changed switches to Custom with the message, and the drop goes to the line (${sizeText})`, JSON.stringify({ beforeDrag, dragFault, stateDrag, toast, afterDrag }))
      await pickSort(b, "sort-custom")
      await until(async () => same((await seen(b)).files, ["Sigma", "Omega", "Kappa book", "Beta"]) && same((await seen(b)).groups, KINDS[0].forward.groups), "the second device shows the custom order of the first", 20_000)
      expect(true, `${name}: LS-5 the second device shows the same custom order (${sizeText})`)

      // LS-5: a drop on the middle of a folder does not switch the kind.
      await hideToast(a)
      await pickSort(a, "sort-name")
      await focusBox(a)
      await dragRow(a, "mouse", file("Beta"), () => centerOf(a, group("Mango")))
      await until(async () => (await placeOf(a, file("Beta")))?.parent === "Mango", "Beta is inside Mango", 15_000)
      const stateMiddle = await sortState(a)
      expect(stateMiddle?.kind === "name" && (await toastText(a)) === null && same((await seen(a)).files, ["Kappa book", "Omega", "Sigma"]), `${name}: LS-5 a drop on the middle of a folder moves the PDF inside and keeps the kind (${sizeText})`, JSON.stringify({ stateMiddle, toast: await toastText(a) }))

      // LS-6: the button and the menu work with a finger, the pen and the mouse.
      await a.tap(sortButton)
      await a.waitForSelector(".menu")
      await a.tap('.menu [data-item="sort-type"]')
      await a.waitForSelector(".menu", { state: "detached" })
      const byFinger = await sortState(a)
      const pressPen = async (selector) => {
        const [x, y] = await centerOf(a, selector)
        await fire(a, "pen", "pointerdown", x, y)
        await a.waitForTimeout(60)
        await fire(a, "pen", "pointerup", x, y)
      }
      await pressPen(sortButton)
      await a.waitForSelector(".menu", { timeout: 5_000 })
      await pressPen('.menu [data-item="sort-added"]')
      await a.waitForSelector(".menu", { state: "detached", timeout: 5_000 })
      const byPen = await sortState(a)
      await pickSort(a, "sort-name")
      const byMouse = await sortState(a)
      expect(byFinger?.kind === "type" && byPen?.kind === "added" && byMouse?.kind === "name", `${name}: LS-6 the sort button and its menu work with a finger, with the pen and with the mouse (${sizeText})`, JSON.stringify({ byFinger, byPen, byMouse }))

      // ---- Clean up, so that the next window starts with an empty list ----
      await openGroup(a, group("Kiwi"), true)
      for (const title of ["Kiwi-a", "Kiwi-b", "Kiwi", "Mango", "Plum", "Empty", box]) {
        await rowMenu(a, group(title), "Delete")
        await answerAsk(a)
        await a.waitForSelector(group(title), { state: "detached", timeout: 15_000 })
      }
      for (const title of ["Beta", "Omega", "Sigma", "Kappa book", "k-a", "k-b", "m-1", "pl-1"]) {
        await rowMenu(a, file(title), "Delete")
        await a.waitForSelector(file(title), { state: "detached", timeout: 15_000 })
      }
      const sortRows = [box, "Empty", "Kiwi", "Kiwi-a", "Kiwi-b", "Mango", "Plum", "Beta", "Omega", "Sigma", "Kappa book", "k-a", "k-b", "m-1", "pl-1"].map((title) => `.rows > .row[data-name="${title}"]`).join(", ")
      await until(async () => (await b.locator(sortRows).count()) === 0, "the second device has no sort row", 20_000)
    }
    expect(problems.length === 0, `${name}: LO-18 no page error, console error or console warning in the list order steps`, problems.join(" | "))
  } finally {
    for (const context of contexts) await context.close().catch(() => undefined)
    for (const bridge of bridges) await bridge.stop()
    rmSync(home, { recursive: true, force: true })
  }
}
