import path from "node:path"
import { exportedFacts, openToolPdf, pageItems, pathPage, tapPage } from "./check-editor-textbox.mjs"

export async function checkItems(name, page, shot, kit) {
  const { expect, isShown, thumbMenu, goToNumber } = kit
  const [id] = await openToolPdf(name, page, kit, "word-comments-pdf", ["Alpha beta gamma", "Second line words"])
  await page.click('[data-tool="select-text"]')
  const selection = [[80 / 612, 90 / 792], [130 / 612, 91 / 792], [160 / 612, 110 / 792], [180 / 612, 128 / 792]]
  await pathPage(page, id, selection, 110)
  await page.waitForSelector(".text-select-menu", { state: "visible" })
  const menu = await page.locator(".text-select-menu").innerText()
  expect((await pageItems(page, id)) === "hl" && ["Copy text", "Color", "Delete"].every((t) => menu.includes(t)), `${name}: B2a a drag makes word highlights at once and opens the three-action menu`, menu)
  await shot(page, "text-select-menu")
  // A fake native bridge verifies the copied string without the real clipboard.
  await page.evaluate(() => { window.xPdfHost = { copyText: async (text) => { window.copiedSelection = text } } })
  await page.click('[data-action="text-copy"]')
  const copied = await page.evaluate(() => window.copiedSelection)
  await page.evaluate(() => { delete window.xPdfHost })
  expect(copied?.startsWith("Alpha beta gamma\nSecond"), `${name}: B2b Copy text keeps reading order and the line break`, copied)
  await page.click('[data-action="text-color"]')
  await page.click(".text-select-colors button:last-child")
  expect((await pageItems(page, id)) === "hl", `${name}: B2c Color changes the existing highlight, not its count`)
  await page.click('[data-action="text-delete"]')
  expect((await pageItems(page, id)) === "", `${name}: B2d Delete removes only that highlight`)
  await page.click('[data-action="undo"]')
  expect((await pageItems(page, id)) === "hl", `${name}: B2e one Undo restores the highlight`)
  await pathPage(page, id, [...selection].reverse(), 111)
  await page.waitForSelector(".text-select-menu", { state: "visible" })
  expect((await pageItems(page, id)) === "hl,hl", `${name}: B2f a backwards drag also snaps to words`)
  await page.click('[data-tool="comment"]')
  await tapPage(page, id, [0.55, 0.5], 112)
  await page.waitForSelector(".comment-card", { state: "visible" })
  await page.keyboard.type("Xin chào, Nghĩa. Kiểm tra ghi chú.")
  await shot(page, "comment-card")
  expect((await pageItems(page, id)) === "hl,hl,note" && await page.inputValue(".comment-edit") === "Xin chào, Nghĩa. Kiểm tra ghi chú.", `${name}: B3a the comment tool makes one icon and an editable card`)
  await tapPage(page, id, [0.8, 0.8], 113)
  await page.click('[data-tool="pen"]')
  await page.click(".note-icon")
  expect(await isShown(page, ".comment-card"), `${name}: B3b a tap on the icon opens the card with the pen tool on`)
  await page.fill(".comment-edit", "Edited comment, tiếng Việt.")
  await tapPage(page, id, [0.8, 0.8], 114)
  await page.click('[data-action="undo"]')
  await page.click(".note-icon")
  expect(await page.inputValue(".comment-edit") === "Xin chào, Nghĩa. Kiểm tra ghi chú.", `${name}: B3c one Undo takes back the comment edit session`)
  await page.click('[data-action="comment-delete"]')
  expect((await pageItems(page, id)) === "hl,hl", `${name}: B3d Delete removes the comment`)
  await page.click('[data-action="undo"]')
  expect((await pageItems(page, id)) === "hl,hl,note", `${name}: B3e Undo restores the comment and its text`)

  await page.evaluate(() => { navigator.canShare = () => false })
  await page.click('[data-action="tool-panel"]')
  const exported = await exportedFacts(page, path.join(kit.logDir, `editor-${name}-comment-export.pdf`), () => page.click('[data-action="export"]'))
  expect(exported.notes[0] === "Xin chào, Nghĩa. Kiểm tra ghi chú." && exported.text.includes("Alpha beta gamma"), `${name}: B3f Export keeps a real Unicode PDF comment and the original text`, JSON.stringify(exported.notes))
  await page.click('[data-action="tool-panel"]')

  // Lasso all items. Duplicate and undo, then copy the page with the items.
  await page.click('[data-tool="lasso"]')
  await pathPage(page, id, [[0.07, 0.07], [0.8, 0.07], [0.8, 0.7], [0.07, 0.7], [0.07, 0.09]], 115)
  const selected = await page.locator(".lasso-box").getAttribute("data-count")
  expect(selected === "3", `${name}: B4a the lasso selects text highlights and the comment icon`, `count ${selected}`)
  const oldNote = await page.locator(".note-icon").boundingBox()
  const hiddenDuringMove = await page.evaluate(async () => {
    const page = document.querySelector('.page[data-page-id="p1"]').getBoundingClientRect()
    const stage = document.querySelector(".scroller")
    const fire = (type, x, y, buttons) => stage.dispatchEvent(new PointerEvent(type, {
      bubbles: true, cancelable: true, pointerType: "pen", pointerId: 247, isPrimary: true,
      clientX: page.left + x * page.width, clientY: page.top + y * page.height,
      button: 0, buttons, width: 1, height: 1,
    }))
    fire("pointerdown", 0.35, 0.35, 1)
    fire("pointermove", 0.4, 0.38, 1)
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    const hidden = getComputedStyle(document.querySelector(".note-icon")).visibility === "hidden"
    fire("pointerup", 0.4, 0.38, 0)
    return hidden
  })
  await page.waitForTimeout(100)
  const movedNote = await page.locator(".note-icon").boundingBox()
  expect(hiddenDuringMove && movedNote.x > oldNote.x + 10, `${name}: B4e a lasso move hides the old note during the drag and moves its button at pen up`)
  await page.click('[data-action="undo"]')
  await page.click('[data-action="lasso-duplicate"]')
  expect((await pageItems(page, id)).split(",").length === 6, `${name}: B4b Duplicate copies all selected items`)
  await page.click('[data-action="undo"]')
  expect((await pageItems(page, id)).split(",").length === 3, `${name}: B4c Undo removes all copies in one step`)
  await thumbMenu(page, id, "add-copy")
  const ids = await kit.pageIds(page)
  await goToNumber(page, 2)
  const items = await pageItems(page, ids[1])
  expect(items === "hl,hl,note", `${name}: B4d a page copy includes the new items`, items)
  await page.click('[data-action="back"]')
  await page.waitForSelector(".list-bar", { state: "visible" })

  // No OCR. An image-only PDF gets no highlight and a plain note.
  const [blank] = await openToolPdf(name, page, kit, "select-no-text", [])
  await page.click('[data-tool="select-text"]')
  await pathPage(page, blank, [[0.15, 0.15], [0.5, 0.3]], 116)
  await page.waitForTimeout(250)
  expect((await pageItems(page, blank)) === "" && !(await isShown(page, ".text-select-menu")), `${name}: B2g a page with no text gets no highlight`)
  await page.click('[data-tool="pen"]')
  await page.click('[data-action="back"]')
  await page.waitForSelector(".list-bar", { state: "visible" })
}
