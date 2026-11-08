// The browser steps for text boxes (unit 3.1, part B1): tap with the T tool,
// type, wrap, finish, reopen, edit, change the width, Undo and Redo. The same
// text box then goes into the lasso and the Export steps of
// check-editor-text.mjs. All input is synthetic Pointer Events of type "pen".

import { makeTestPdf } from "../packages/editor/make-test-pdf.mjs"
import path from "node:path"
import { readFileSync } from "node:fs"
import { createRequire } from "node:module"

const require = createRequire(new URL("../packages/editor/package.json", import.meta.url))
const pdfjs = await import(require.resolve("pdfjs-dist/legacy/build/pdf.mjs"))

export async function exportedFacts(page, file, act) {
  const [download] = await Promise.all([page.waitForEvent("download", { timeout: 30_000 }), act()])
  await download.saveAs(file)
  const bytes = readFileSync(file)
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes), verbosity: 0 })
  const doc = await task.promise
  const first = await doc.getPage(1)
  const text = (await first.getTextContent()).items.filter((i) => "str" in i).map((i) => i.str).join(" ")
  const notes = (await first.getAnnotations()).filter((a) => a.subtype === "Text").map((a) => a.contentsObj.str)
  await task.destroy()
  return { text, notes, bytes }
}

export const pathPage = (page, id, points, pointerId = 100) => page.evaluate(async ({ id, points, pointerId }) => {
  const scroller = document.querySelector(".scroller")
  const r = document.querySelector(`.page[data-page-id="${id}"]`).getBoundingClientRect()
  const fire = (type, p) => scroller.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerType: "pen", pointerId, isPrimary: true, clientX: r.left + p[0] * r.width, clientY: r.top + p[1] * r.height, width: 1, height: 1, button: 0, buttons: type === "pointerup" ? 0 : 1 }))
  fire("pointerdown", points[0])
  for (const p of points.slice(1)) { await new Promise((r) => setTimeout(r, 18)); fire("pointermove", p) }
  fire("pointerup", points.at(-1))
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
}, { id, points, pointerId })

export const BOX_TEXT = "Xin chào, Nghĩa"
export const BOX_LONG = " Đây là một dòng dài để kiểm tra việc ngắt dòng của hộp chữ trong tệp PDF."

// A tap of the pen on a page, in fractions of the page.
export const tapPage = (page, id, at, pointerId = 71) =>
  page.evaluate(
    async ({ id, at, pointerId }) => {
      const scroller = document.querySelector(".scroller")
      const rect = document.querySelector(`.page[data-page-id="${id}"]`).getBoundingClientRect()
      const x = rect.left + rect.width * at[0]
      const y = rect.top + rect.height * at[1]
      const fire = (type) => scroller.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId, pointerType: "pen", isPrimary: true, clientX: x, clientY: y, width: 1, height: 1, button: 0, buttons: type === "pointerup" ? 0 : 1, pressure: type === "pointerup" ? 0 : 0.5 }))
      fire("pointerdown")
      await new Promise((r) => setTimeout(r, 30))
      fire("pointerup")
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    },
    { id, at, pointerId },
  )

// The state of the text editor: open or not, the text, the box of the field.
export const editorState = (page) =>
  page.evaluate(() => {
    const editor = document.querySelector(".text-editor")
    const field = document.querySelector(".text-edit")
    const handle = document.querySelector(".text-handle")
    const box = field?.getBoundingClientRect()
    const grip = handle?.getBoundingClientRect()
    return {
      open: !!editor && !editor.hidden,
      value: field?.value ?? "",
      focused: document.activeElement === field,
      width: box?.width ?? 0,
      height: box?.height ?? 0,
      left: box?.left ?? 0,
      top: box?.top ?? 0,
      grip: grip ? [grip.left + grip.width / 2, grip.top + grip.height / 2] : null,
    }
  })

export const pageItems = (page, id) => page.evaluate((id) => document.querySelector(`.page[data-page-id="${id}"]`)?.dataset.items ?? "", id)

// Opens a PDF with some text lines and makes the view clean for the tools.
export async function openToolPdf(name, page, kit, fileName, lines, pages = 1) {
  const { isShown, pageIds } = kit
  const row = (n) => `.row.file[data-name="${n}"]`
  if (!(await isShown(page, ".list-bar"))) {
    await page.click('[data-action="back"]')
    await page.waitForSelector(".list-bar", { state: "visible" })
  }
  await page.setViewportSize({ width: 820, height: 1180 })
  const buffer = makeTestPdf({ pages: Array.from({ length: pages }, (_, i) => ({ lines: lines.map((line) => (pages > 1 ? `${line} ${i + 1}` : line)) })) })
  await page.setInputFiles("input.file-input", { name: `${fileName}.pdf`, mimeType: "application/pdf", buffer })
  await page.waitForSelector(row(fileName))
  await page.click(`${row(fileName)} .row-main`)
  await page.waitForSelector('.page[data-page="1"][data-rendered="1"]', { timeout: 20_000 })
  await page.waitForTimeout(400)
  // WHY: the panels stay from earlier steps and would cover the page.
  for (const [panel, action] of [
    [".side-panel", "side-panel"],
    [".tool-panel", "tool-panel"],
  ]) {
    if (await isShown(page, panel)) await page.click(`[data-action="${action}"]`)
  }
  await page.waitForTimeout(300)
  return pageIds(page)
}

export async function checkTextBox(name, page, shot, kit) {
  const { expect, inkOf } = kit
  const [pageId] = await openToolPdf(name, page, kit, "text-box-pdf", ["Under the text box", "Second line of the page", "Third line of the page"])
  await page.click('[data-tool="text"]')
  const tool = await page.evaluate(() => document.querySelector(".pdf-view")?.dataset.activeTool)
  expect(tool === "text", `${name}: B1a the T tool is on`, `tool ${tool}`)
  const sizeShown = await page.evaluate(() => ({ slider: document.querySelector('[data-action="size"]')?.dataset.value, min: document.querySelector('[data-action="size"] input')?.min, max: document.querySelector('[data-action="size"] input')?.max }))
  expect(sizeShown.slider === "14", `${name}: B1b the size slider starts at 14 points for the T tool`, JSON.stringify(sizeShown))

  // ---- Tap and type ---------------------------------------------------------
  const inkBefore = (await inkOf(page, pageId)).pixels
  await tapPage(page, pageId, [0.2, 0.55], 71)
  const opened = await editorState(page)
  expect(opened.open && opened.focused && (await pageItems(page, pageId)) === "", `${name}: B1c a tap opens an empty field with the cursor, and no item exists yet`, JSON.stringify(opened))
  await page.keyboard.type(BOX_TEXT)
  await page.waitForTimeout(150)
  const typed = await editorState(page)
  expect(typed.value === BOX_TEXT && (await pageItems(page, pageId)) === "text", `${name}: B1d typing makes one text box with the Vietnamese letters`, `value "${typed.value}", items "${await pageItems(page, pageId)}"`)
  const oneLine = typed.height
  await page.keyboard.type(BOX_LONG)
  await page.waitForTimeout(150)
  const wrapped = await editorState(page)
  expect(wrapped.height > oneLine * 1.8, `${name}: B1e a long line wraps inside the box`, `height one line ${oneLine.toFixed(1)}, now ${wrapped.height.toFixed(1)}`)
  await shot(page, "text-box")

  // ---- Finish ---------------------------------------------------------------
  await tapPage(page, pageId, [0.5, 0.9], 72)
  await page.waitForTimeout(200)
  const closed = await editorState(page)
  const inkAfter = (await inkOf(page, pageId)).pixels
  expect(!closed.open && (await pageItems(page, pageId)) === "text" && inkAfter > inkBefore + 200, `${name}: B1f a tap outside closes the field, the page draws the text, and no new box opens`, `open ${closed.open}, items "${await pageItems(page, pageId)}", ink ${inkBefore} to ${inkAfter}`)

  // ---- Reopen and edit ----------------------------------------------------------
  await tapPage(page, pageId, [0.25, 0.555], 73)
  const reopened = await editorState(page)
  expect(reopened.open && reopened.value === BOX_TEXT + BOX_LONG && (await pageItems(page, pageId)) === "text", `${name}: B1g a tap on the box with T on opens it again with the same text`, `value "${reopened.value}"`)
  await page.keyboard.press("End")
  await page.keyboard.type(" Sửa")
  await page.waitForTimeout(150)
  const edited = await editorState(page)
  expect(edited.value === BOX_TEXT + BOX_LONG + " Sửa", `${name}: B1h an edit adds to the text`, `value "${edited.value}"`)

  // ---- Change the width ---------------------------------------------------------
  const widthBefore = edited.width
  const dragged = await page.evaluate(
    async ({ grip }) => {
      const handle = document.querySelector(".text-handle")
      const fire = (type, x, y) => handle.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 74, pointerType: "pen", isPrimary: true, clientX: x, clientY: y, width: 1, height: 1, button: 0, buttons: type === "pointerup" ? 0 : 1 }))
      fire("pointerdown", grip[0], grip[1])
      for (let i = 1; i <= 8; i++) {
        await new Promise((r) => setTimeout(r, 12))
        fire("pointermove", grip[0] - i * 12, grip[1])
      }
      fire("pointerup", grip[0] - 96, grip[1])
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
      return true
    },
    { grip: edited.grip },
  )
  await page.waitForTimeout(200)
  const narrow = await editorState(page)
  expect(dragged && narrow.width < widthBefore - 40 && narrow.height > edited.height, `${name}: B1i the width handle makes the box narrower and the text wraps more`, `width ${widthBefore.toFixed(0)} to ${narrow.width.toFixed(0)}, height ${edited.height.toFixed(0)} to ${narrow.height.toFixed(0)}`)
  await tapPage(page, pageId, [0.5, 0.9], 75)
  await page.waitForTimeout(200)

  // ---- Undo and Redo -----------------------------------------------------------------
  const undo = async () => {
    await page.click('[data-action="undo"]')
    await page.waitForTimeout(150)
  }
  const redo = async () => {
    await page.click('[data-action="redo"]')
    await page.waitForTimeout(150)
  }
  const widthOf = async () => {
    await tapPage(page, pageId, [0.25, 0.555], 76)
    const state = await editorState(page)
    await tapPage(page, pageId, [0.5, 0.9], 77)
    return state
  }
  await undo()
  const afterUndoWidth = await widthOf()
  expect(Math.abs(afterUndoWidth.width - widthBefore) < 3 && afterUndoWidth.value.endsWith("Sửa"), `${name}: B1j one Undo takes back the width and keeps the edit`, `width ${afterUndoWidth.width.toFixed(0)} (was ${widthBefore.toFixed(0)}), value ends "${afterUndoWidth.value.slice(-6)}"`)
  await undo()
  const afterUndoEdit = await widthOf()
  expect(afterUndoEdit.value === BOX_TEXT + BOX_LONG, `${name}: B1k the next Undo takes back the edit session`, `value "${afterUndoEdit.value}"`)
  await undo()
  expect((await pageItems(page, pageId)) === "", `${name}: B1l the next Undo removes the box (add and first typing are one step)`, `items "${await pageItems(page, pageId)}"`)
  await redo()
  await redo()
  await redo()
  const afterRedo = await widthOf()
  expect(Math.abs(afterRedo.width - narrow.width) < 3 && afterRedo.value === edited.value, `${name}: B1m three Redo bring back the box, the edit and the width`, `width ${afterRedo.width.toFixed(0)} (was ${narrow.width.toFixed(0)}), value "${afterRedo.value.slice(-8)}"`)

  // ---- An empty box leaves nothing ----------------------------------------------------
  await tapPage(page, pageId, [0.2, 0.75], 78)
  await tapPage(page, pageId, [0.5, 0.92], 79)
  expect((await pageItems(page, pageId)) === "text", `${name}: B1n a box that gets no letter leaves no item`, `items "${await pageItems(page, pageId)}"`)

  // ---- A box that ends empty after typing is removed -----------------------------------
  await tapPage(page, pageId, [0.2, 0.75], 80)
  await page.keyboard.type("abc")
  await page.keyboard.press("Backspace")
  await page.keyboard.press("Backspace")
  await page.keyboard.press("Backspace")
  await page.waitForTimeout(100)
  const withBox = await pageItems(page, pageId)
  await tapPage(page, pageId, [0.5, 0.92], 81)
  await page.waitForTimeout(150)
  const afterEmpty = await pageItems(page, pageId)
  expect(withBox === "text,text" && afterEmpty === "text", `${name}: B1o a box that ends empty after typing is removed`, `during "${withBox}", after "${afterEmpty}"`)

  await page.click('[data-tool="pen"]')
  await page.evaluate(() => { navigator.canShare = () => false })
  await page.click('[data-action="tool-panel"]')
  const exportFile = path.join(kit.logDir, `editor-${name}-text-box-export.pdf`)
  const exported = await exportedFacts(page, exportFile, () => page.click('[data-action="export"]'))
  expect(exported.text.includes(BOX_TEXT) && exported.text.includes("Sửa") && Buffer.from(exported.bytes).toString("latin1").includes("NotoSans"), `${name}: B1p Export has selectable Vietnamese text and the embedded font`, exported.text)
  await page.click('[data-action="tool-panel"]')
  // The actual exported page is opened again for a visual comparison.
  await page.click('[data-action="back"]')
  await page.waitForSelector(".list-bar", { state: "visible" })
  await page.setInputFiles("input.file-input", { name: "text-box-export.pdf", mimeType: "application/pdf", buffer: exported.bytes })
  await page.click('.row.file[data-name="text-box-export"] .row-main')
  await kit.waitPageRendered(page, "p1")
  await shot(page, "text-box-export")
  const fonts = await page.evaluate(async () => {
    await navigator.serviceWorker.ready
    const requests = (await Promise.all((await caches.keys()).map(async (key) => (await (await caches.open(key)).keys()).map((r) => r.url)))).flat()
    return requests.some((url) => /NotoSans.*\.ttf/.test(url))
  })
  expect(fonts, `${name}: B1q the offline app cache holds the Noto Sans font`)
  await page.click('[data-action="back"]')
  await page.waitForSelector(".list-bar", { state: "visible" })
}
