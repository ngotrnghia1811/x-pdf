import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { makePicture, waitPictures, renderPictureExport } from "./check-editor-picture.mjs"

export async function checkDesktopPictures(A, page, shot, kit) {
  const { makePdf, library, openPdf, until, expect, sha256, openSettings, closeSettings, pdfLib } = kit
  await library(page)
  const original = path.join(A.folder, "Unit32.pdf")
  const copy = path.join(A.folder, "Unit32 (ink).pdf")
  await makePdf(original, "Mac pictures", 1)
  await page.waitForSelector('.row.file[data-name="Unit32"]', { timeout: 20000 })
  const before = sha256(original)
  await openPdf(page, "Unit32")
  for (const [panel, action] of [[".side-panel", "side-panel"], [".tool-panel", "tool-panel"]]) if (await page.locator(panel).isVisible()) await page.click(`[data-action="${action}"]`)
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.click('[data-action="picture"]')])
  await chooser.setFiles(await makePicture(page))
  await waitPictures(page, 1)
  expect(true, "27a the Mac Picture button opens its file picker and inserts the picture")
  await openSettings(page)
  await page.click('.settings-tab[data-section="folder"]')
  await page.check('[data-setting="keepInkCopies"]')
  await closeSettings(page)
  const kept = await until(() => existsSync(copy), 20000)
  const hasImage = async () => {
    const doc = await pdfLib.PDFDocument.load(readFileSync(copy))
    const images = doc.getPage(0).node.Resources()?.lookup(pdfLib.PDFName.of("XObject"), pdfLib.PDFDict)
    return images?.keys().some((key) => images.lookup(key)?.dict?.lookup(pdfLib.PDFName.of("Subtype")) === pdfLib.PDFName.of("Image"))
  }
  expect(Boolean(kept) && await hasImage(), "27b Keep ink copies embeds picture bytes in the ink copy")
  await page.click('[data-action="tool-panel"]')
  await page.click('[data-action="export"]')
  await page.waitForFunction(() => document.querySelector('.export-note')?.textContent?.startsWith('Saved "Unit32 (ink).pdf"'), null, { timeout: 20000 })
  expect(await hasImage() && sha256(original) === before, "27c Mac Export embeds the picture and keeps the original SHA-256")
  await page.click('[data-action="tool-panel"]')
  const pixels = await renderPictureExport(readFileSync(copy), path.join(kit.logDir, "desktop-picture-export-page-1.png"))
  expect(pixels.red > 100 && pixels.blue > 100, "27d the Mac ink copy renders both halves of the picture", JSON.stringify(pixels))
  await shot(page, "A-picture")
  await openSettings(page)
  await page.click('.settings-tab[data-section="folder"]')
  await page.uncheck('[data-setting="keepInkCopies"]')
  await closeSettings(page)
  await library(page)
}
