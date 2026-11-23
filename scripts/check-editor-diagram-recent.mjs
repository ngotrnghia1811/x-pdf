// Steps 19a to 19i of unit 4.10 (lines 4 and 6, Q-A 2:8.7): the diagrams in the Recent part of the list.
// `checkDiagrams` in check-editor-diagrams.mjs calls this after its own steps, with its fake Macs
// and its iPad context. By then the context has opened five diagrams. Nothing here touches a real
// diagram. The step 17b of the diagrams check stays the guard for "no full redraw".

import { makeTestPdf } from "../packages/editor/make-test-pdf.mjs"

const ids = (page) => page.evaluate(() => JSON.parse(localStorage.getItem("x-pdf.recent") ?? "[]"))
const names = (page) => page.$$eval(".recent .recent-row", (rows) => rows.map((row) => row.dataset.name))

export async function checkDiagramRecent({ name, expect, a, ipad, withHubOff, shot, helpers }) {
  const { diagramRow, goBack, openFolders, sceneIn, sleep, until } = helpers
  const recentDiagram = (title) => `.recent .row.recent-diagram[data-name="${title}"]`

  // 19a. The rows of the diagrams that this context opened, newest first, mixed in one list.
  // The order of the opens in the diagrams check: Draft diagram, Architecture, Blank board, Flow,
  // Notes, Architecture, Flow. Each later open moves the diagram to the top.
  await a.waitForSelector(".recent .recent-diagram", { timeout: 10_000 })
  const first = await names(a)
  expect(first.join(",") === "Flow,Architecture,Notes,Blank board,Draft diagram", `${name}: 19a Recent shows the opened diagrams, newest first`, first.join(","))
  const flowText = (await a.textContent(recentDiagram("Flow"))) ?? ""
  const sub = await a.textContent(`${recentDiagram("Flow")} .row-path`)
  expect(sub === "MacAlpha > beta" && /Version \d+/.test(flowText) && (await a.locator(`${recentDiagram("Flow")} .row-icon`).count()) === 1, `${name}: 19a a Recent diagram row has an icon, the title, the version and "Mac > project"`, `${sub} // ${flowText}`)
  // WHY: the rows of the Diagrams part keep their class, so the older steps find only their own rows.
  const inPart = await a.locator(".row.diagram").count()
  const inRecent = await a.locator(".recent .row.diagram").count()
  expect(inRecent === 0 && inPart >= 1, `${name}: 19a the Recent rows are not rows of the Diagrams part`, `part ${inPart}, recent ${inRecent}`)
  const saved = await ids(a)
  expect(saved.length === 5 && saved.every((id) => id.startsWith("diagram:")) && saved[0].startsWith("diagram:MacAlpha|"), `${name}: 19a the saved list holds "diagram:" ids`, saved.join(" // "))
  await shot(a, "recent-diagrams")

  // 19b. A PDF opens: it goes to the top of the same list, before the diagrams.
  await a.setInputFiles("input.file-input", { name: "recent-mix.pdf", mimeType: "application/pdf", buffer: makeTestPdf({ pages: [{ lines: ["Recent mix", "Some text on the page"] }] }) })
  await a.waitForSelector('.row.file[data-name="recent-mix"]', { timeout: 20_000 })
  await a.click('.row.file[data-name="recent-mix"] .row-main')
  await a.waitForSelector('.page[data-rendered="1"]', { timeout: 20_000 })
  await a.click('[data-action="back"]')
  await a.waitForSelector(".file-list:not([hidden])", { timeout: 20_000 })
  const mixed = await names(a)
  expect(mixed.join(",") === "recent-mix,Flow,Architecture,Notes,Blank board,Draft diagram", `${name}: 19b a PDF and the diagrams share one list, newest first`, mixed.join(","))

  // 19c. A tap on a Recent diagram row opens the diagram, and Back moves it to the top.
  await a.click(`${recentDiagram("Notes")} .row-main`)
  await a.waitForSelector(".diagram-view[data-ready='1']", { timeout: 30_000 })
  await a.waitForSelector(".diagram-view .excalidraw canvas.interactive", { timeout: 30_000 })
  const notes = await sceneIn(a)
  await goBack(a)
  const afterTap = await names(a)
  expect(notes.elements.length >= 1 && afterTap[0] === "Notes" && afterTap.filter((n) => n === "Notes").length === 1, `${name}: 19c a tap on a Recent diagram row opens it, and it moves to the top with no duplicate`, `${notes.elements.length} elements, ${afterTap.join(",")}`)

  // 19d. Offline: the device has a copy, so the diagram opens with no hub.
  await withHubOff(async () => {
    await ipad.setOffline(true).catch(() => undefined)
    await a.click(`${recentDiagram("Architecture")} .row-main`)
    await a.waitForSelector(".diagram-view[data-ready='1']", { timeout: 30_000 })
    await a.waitForSelector(".diagram-view .excalidraw canvas.interactive", { timeout: 30_000 })
    const offlineScene = await sceneIn(a)
    expect(offlineScene.elements.length === 90, `${name}: 19d a Recent diagram opens with no hub when the device has a copy`, `${offlineScene.elements.length} elements`)
    await goBack(a)
  })
  await ipad.setOffline(false).catch(() => undefined)
  await a.evaluate(() => window.dispatchEvent(new Event("online")))

  // 19e. The menu has one item, and the row has no drag.
  const row = recentDiagram("Draft diagram")
  const dragAttribute = await a.getAttribute(row, "data-drag")
  await a.click(`${row} .row-menu`)
  await a.waitForSelector(".menu .menu-item", { timeout: 5000 })
  const items = await a.$$eval(".menu .menu-item", (nodes) => nodes.map((node) => node.textContent))
  expect(items.length === 1 && items[0] === "Remove from Recent" && dragAttribute === null, `${name}: 19e the menu of a Recent diagram row has only "Remove from Recent", and the row has no drag`, `${items.join(" | ")}, drag ${dragAttribute}`)

  // 19f. "Remove from Recent" removes the row and leaves the diagram in its part.
  await a.click('.menu .menu-item:text-is("Remove from Recent")')
  await until(async () => (await a.locator(row).count()) === 0, "the Recent row is gone", 5000)
  await openFolders(a, "MacAlpha", "alpha")
  const still = await a.locator(diagramRow("Draft diagram")).count()
  const savedAfter = await ids(a)
  expect(still === 1 && savedAfter.length === 5 && !savedAfter.some((id) => id.includes("|draft")), `${name}: 19f Remove from Recent leaves the diagram in the Diagrams part`, `rows in part ${still}, saved ${savedAfter.length}`)

  // 19g. A search or a color filter hides the Recent part, and clearing it brings the part back.
  await a.fill(".list-search", "Flow")
  await until(async () => (await a.locator(".recent").count()) === 0, "Recent hides while a search shows", 5000)
  await a.fill(".list-search", "")
  await until(async () => (await a.locator(".recent").count()) === 1, "Recent comes back", 5000)
  expect(true, `${name}: 19g the Recent part hides while a search shows and comes back after it`)

  // 19h. A diagram that is gone drops out of the saved list at the next open, when the list is here.
  await a.evaluate(() => {
    const list = JSON.parse(localStorage.getItem("x-pdf.recent") ?? "[]")
    localStorage.setItem("x-pdf.recent", JSON.stringify([...list, "diagram:MacGone|/nowhere|ghost"].slice(-8)))
  })
  await a.reload()
  await a.waitForSelector("body[data-ready='1']", { timeout: 20_000 })
  await a.waitForSelector(".recent .recent-diagram", { timeout: 20_000 })
  const hidden = (await names(a)).includes("ghost")
  await a.click('.row.file[data-name="recent-mix"] .row-main')
  await a.waitForSelector('.page[data-rendered="1"]', { timeout: 20_000 })
  await a.click('[data-action="back"]')
  await a.waitForSelector(".file-list:not([hidden])", { timeout: 20_000 })
  const kept = await ids(a)
  expect(!hidden && !kept.includes("diagram:MacGone|/nowhere|ghost") && kept[0] !== undefined, `${name}: 19h a diagram that is gone shows nowhere and drops out of the saved list at the next open`, kept.join(" // "))
  await sleep(200)

  // 19i. The Mac folders and the project folders of the Diagrams part have the space and the line
  // of a folder row (line 6, Q-A 2:8.7). The rows of the diagrams keep the plain row.
  const look = await a.evaluate(() => {
    const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize)
    // WHY a probe: the computed line color of a row is a plain rgb, so the probe gives the wanted rgb of each variable.
    const lineOf = (variable) => {
      const probe = document.createElement("div")
      probe.style.cssText = `border-bottom: 1px solid var(${variable}); position: absolute; visibility: hidden`
      document.body.append(probe)
      const color = getComputedStyle(probe).borderBottomColor
      probe.remove()
      return color
    }
    const read = (node) => {
      const style = getComputedStyle(node)
      return { top: Number.parseFloat(style.marginTop) / rem, line: style.borderBottomColor }
    }
    const diagram = document.querySelector(".diagrams .row.diagram")
    return { folders: [...document.querySelectorAll(".row.diagram-folder")].map(read), diagram: diagram ? read(diagram) : null, folderLine: lineOf("--folder-line"), rowLine: lineOf("--row-line") }
  })
  const spaced = look.folders.length >= 3 && look.folders.every((folder) => folder.top === 0.5 && folder.line === look.folderLine)
  expect(spaced && look.diagram !== null && look.diagram.top === 0 && look.diagram.line === look.rowLine && look.folderLine !== look.rowLine, `${name}: 19i a Mac folder and a project folder have 0.5rem more space above and the folder line, and a diagram row keeps the plain row`, JSON.stringify(look))
}
