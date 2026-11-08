import { existsSync } from "node:fs"
import path from "node:path"
import { makeTestPdf } from "../packages/editor/make-test-pdf.mjs"
import { makePicture, waitPictures, picturePixels, cropRight } from "./check-editor-picture.mjs"
import { tapPage } from "./check-editor-textbox.mjs"

export const pictureKeys = (page) => page.evaluate(async () => {
  const db = await new Promise((resolve) => { const r = indexedDB.open("x-pdf-files"); r.onsuccess = () => resolve(r.result) })
  const store = db.transaction("pdfs").objectStore("pdfs")
  const keys = new Promise((resolve) => { const r = store.getAllKeys(); r.onsuccess = () => resolve(r.result) })
  const values = new Promise((resolve) => { const r = store.getAll(); r.onsuccess = () => resolve(r.result) })
  const [names, bytes] = await Promise.all([keys, values])
  db.close()
  return names.filter((_, i) => bytes[i][0] === 0x89 || bytes[i][0] === 0xff)
})

export async function checkSyncedPictures(name, a, b, shot, kit) {
  const { expect, cut, waitStatus, rowMenu, answerAsk } = kit
  for (const page of [a, b]) {
    await page.click('[data-action="back"]')
    await page.waitForSelector('.list-bar')
  }
  const row = '.row.file[data-name="sync-pictures"]'
  await a.setInputFiles('input.file-input', { name: "sync-pictures.pdf", mimeType: "application/pdf", buffer: makeTestPdf({ pages: [{ lines: ["Pictures across two devices"] }] }) })
  for (const page of [a, b]) {
    await page.waitForSelector(row, { timeout: 20000 })
    await page.click(`${row} .row-main`)
    await page.waitForSelector('.page[data-rendered="1"]')
    for (const [panel, action] of [[".side-panel", "side-panel"], [".tool-panel", "tool-panel"]]) if (await page.locator(panel).isVisible()) await page.click(`[data-action="${action}"]`)
  }
  await a.setInputFiles('input[data-action="picture-file"]', await makePicture(a, "image/png", 241, 121))
  await waitPictures(b, 1)
  expect((await picturePixels(b)).blue > 100, `${name}: P10a B shows A's picture pixels after its bytes arrive`)
  const keys = await pictureKeys(a)
  await b.click('[data-tool="lasso"]')
  await tapPage(b, "p1", [0.5, 0.5], 351)
  await cropRight(b)
  const until = async (test) => {
    for (let i = 0; i < 150; i++) { if (await test()) return true; await a.waitForTimeout(100) }
    return false
  }
  const cropSeen = await until(async () => (await picturePixels(a)).blue < 100 && (await picturePixels(a)).red > 100)
  expect(cropSeen, `${name}: P10b A shows the crop that B saves`)
  await shot(a, "picture-crop-synced")
  const offlinePicture = await makePicture(b, "image/jpeg", 177, 83)
  cut.on = true
  for (const ws of cut.sockets) await ws.close({ code: 1000, reason: "picture offline check" })
  await waitStatus(b, "offline", ".pdf-view", 5000)
  // WHY: WebKit cannot emulate offline with its service worker. Cut its hub links instead.
  if (name === "chromium") await b.context().setOffline(true)
  try {
    // WHY: an in-memory File does not use Playwright's offline file-input shim.
    await b.evaluate(({ base64, name, type }) => {
      const file = new File([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], name, { type })
      const clipboardData = new DataTransfer()
      clipboardData.items.add(file)
      document.querySelector('.scroller').dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData }))
    }, { base64: offlinePicture.buffer.toString("base64"), name: offlinePicture.name, type: offlinePicture.mimeType })
    await waitPictures(b, 2)
    const offlineKeys = (await pictureKeys(b)).filter((sha) => !keys.includes(sha))
    const notUploaded = offlineKeys.length === 1 && offlineKeys.every((sha) => !existsSync(path.join(kit.hubDataDir(), "files", `${sha}.pdf`)))
    expect((await picturePixels(b)).blue > 100 && notUploaded, `${name}: P10c offline insertion stores and draws its bytes on B before any upload`)
  } catch (error) {
    const state = await b.evaluate(() => ({ items: document.querySelector('.page[data-page="1"]')?.dataset.items, text: document.body.innerText.slice(-900) }))
    throw new Error(`Offline picture insert: ${error.message}. ${JSON.stringify(state)}`)
  } finally { cut.on = false; if (name === "chromium") await b.context().setOffline(false) }
  await waitPictures(a, 2)
  const allKeys = await pictureKeys(b)
  const hubHas = () => allKeys.every((sha) => existsSync(path.join(kit.hubDataDir(), "files", `${sha}.pdf`)))
  expect(await until(hubHas), `${name}: P10d the offline picture reaches A and the hub after reconnect`)
  for (const page of [a, b]) await page.click('[data-action="back"]')
  await rowMenu(a, row, "Delete")
  if (!(await a.locator('[data-action="empty-trash"]').isVisible())) await a.click('[data-action="trash"]')
  expect(hubHas() && (await pictureKeys(a)).length >= keys.length, `${name}: P10e Trash keeps picture bytes for Undo and Restore`)
  await a.click('[data-action="empty-trash"]')
  await answerAsk(a)
  const freed = await until(() => allKeys.every((sha) => !existsSync(path.join(kit.hubDataDir(), "files", `${sha}.pdf`))))
  const freedLocal = await until(async () => !(await pictureKeys(b)).some((sha) => allKeys.includes(sha)))
  expect(freed && freedLocal, `${name}: P10f Empty Trash frees the picture bytes on the hub and on B`, `hub ${freed}, local ${freedLocal}`)
}
