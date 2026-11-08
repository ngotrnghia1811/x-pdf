import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { pageItems, pathPage, tapPage } from "./check-editor-textbox.mjs"

export async function checkDesktopItems(A, page, shot, kit) {
  const { makePdf, library, openPdf, until, expect, sha256, openSettings, closeSettings, pdfLib } = kit
  await library(page)
  const original = path.join(A.folder, "Unit31.pdf")
  const copy = path.join(A.folder, "Unit31 (ink).pdf")
  await makePdf(original, "Desktop text selection", 1)
  await page.waitForSelector('.row.file[data-name="Unit31"]', { timeout: 20_000 })
  const before = sha256(original)
  await openPdf(page, "Unit31")
  for (const [panel, action] of [[".side-panel", "side-panel"], [".tool-panel", "tool-panel"]]) {
    if (await page.locator(panel).isVisible()) await page.click(`[data-action="${action}"]`)
  }
  await page.click('[data-tool="text"]')
  await tapPage(page, "p1", [0.2, 0.4], 261)
  await page.keyboard.type("Xin chào, Nghĩa")
  await tapPage(page, "p1", [0.8, 0.8], 262)
  await openSettings(page)
  await page.click('.settings-tab[data-section="folder"]')
  await page.check('[data-setting="keepInkCopies"]')
  await closeSettings(page)
  const textCopy = await until(() => existsSync(copy), 20_000)
  const textSha = textCopy ? sha256(copy) : ""
  await page.click('[data-tool="comment"]')
  await tapPage(page, "p1", [0.55, 0.55], 263)
  await page.keyboard.type("Mac comment, tiếng Việt")
  await tapPage(page, "p1", [0.8, 0.8], 264)
  const noteCopy = await until(() => existsSync(copy) && sha256(copy) !== textSha, 20_000)
  const noteSha = existsSync(copy) ? sha256(copy) : ""
  await page.click('[data-tool="select-text"]')
  await pathPage(page, "p1", [[62 / 595.28, 62 / 841.89], [240 / 595.28, 64 / 841.89]], 265)
  await page.waitForSelector(".text-select-menu", { state: "visible" })
  await page.click('[data-action="text-copy"]')
  const copied = await until(async () => A.app.evaluate(() => globalThis.xPdfCopiedText ?? ""), 5000)
  const hlCopy = await until(() => existsSync(copy) && sha256(copy) !== noteSha, 20_000)
  expect(Boolean(textCopy) && Boolean(noteCopy) && Boolean(hlCopy), "26a Keep ink copies reacts to text, comment typing and snapped highlights", `text ${Boolean(textCopy)}, comment ${Boolean(noteCopy)}, highlight ${Boolean(hlCopy)}`)
  expect(typeof copied === "string" && copied.startsWith("Desktop"), "26b Copy text reaches the native Mac bridge without changing the real clipboard", String(copied))
  await page.click('[data-tool="pen"]')
  await page.click('[data-action="tool-panel"]')
  await page.click('[data-action="export"]')
  await page.waitForFunction(() => document.querySelector(".export-note")?.textContent?.startsWith('Saved "Unit31 (ink).pdf"'), null, { timeout: 20_000 })
  await page.click('[data-action="tool-panel"]')
  const out = await pdfLib.PDFDocument.load(readFileSync(copy))
  const first = out.getPage(0)
  const annot = first.node.lookup(pdfLib.PDFName.of("Annots"), pdfLib.PDFArray).lookup(0, pdfLib.PDFDict)
  const unicode = annot.lookup(pdfLib.PDFName.of("Contents"), pdfLib.PDFHexString).decodeText()
  expect(unicode === "Mac comment, tiếng Việt" && Buffer.from(readFileSync(copy)).toString("latin1").includes("NotoSans") && sha256(original) === before, "26c Mac Export embeds the text font, keeps a Unicode PDF comment and leaves the original bytes", `comment ${unicode}, original unchanged ${sha256(original) === before}`)
  await page.click('[data-tool="lasso"]')
  await pathPage(page, "p1", [[0.04, 0.03], [0.85, 0.03], [0.85, 0.72], [0.04, 0.72], [0.04, 0.04]], 266)
  const selected = await page.locator(".lasso-box").getAttribute("data-count")
  const beforePictures = (await A.app.evaluate(() => globalThis.xPdfCopied ?? [])).length
  await page.click('[data-action="lasso-screenshot"]')
  const picture = await until(async () => (await A.app.evaluate(() => globalThis.xPdfCopied ?? [])).length > beforePictures, 15_000)
  expect(selected === "3" && Boolean(picture) && await pageItems(page, "p1") === "text,note,hl", "26d the lasso Screenshot includes the new item kinds and reaches the Mac bridge", `selected ${selected}, picture ${Boolean(picture)}`)
  await shot(page, "A-text-comment-lasso")
  await openSettings(page)
  await page.click('.settings-tab[data-section="folder"]')
  await page.uncheck('[data-setting="keepInkCopies"]')
  await closeSettings(page)
  await library(page)
}
