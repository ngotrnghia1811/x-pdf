// The sync steps for scribble to erase (unit 4.6): device A scribbles over a
// word. Device B shows the live zigzag while A draws, then shows the word gone
// and no leftover zigzag after pen up. An undo on A brings the word back on B.
// `check-sync.mjs` runs this part and passes `expect`.

import { makeTestPdf } from "../packages/editor/make-test-pdf.mjs"
import { penLift, penPath, scribblePoints, wordStrokes } from "./check-editor-scribble.mjs"

export async function checkSyncedScribble(name, a, b, shot, { expect }) {
  for (const page of [a, b]) {
    // WHY a test: the step before may leave a device in the file list already.
    if (!(await page.locator(".list-bar").isVisible())) await page.click('[data-action="back"]')
    await page.waitForSelector(".list-bar", { state: "visible" })
  }
  const buffer = makeTestPdf({ pages: [{ lines: ["Scribble sync check"] }] })
  await a.setInputFiles("input.file-input", { name: "sync-scribble.pdf", mimeType: "application/pdf", buffer })
  for (const page of [a, b]) {
    await page.waitForSelector('.row.file[data-name="sync-scribble"] .row-main', { timeout: 20_000 })
    await page.click('.row.file[data-name="sync-scribble"] .row-main')
    await page.waitForSelector('.page[data-rendered="1"]', { timeout: 20_000 })
    for (const [panel, action] of [[".side-panel", "side-panel"], [".tool-panel", "tool-panel"]]) {
      if (await page.locator(panel).isVisible()) await page.click(`[data-action="${action}"]`)
    }
    await page.click('[data-tool="pen"]')
  }
  const strokes = (page) => page.evaluate(() => Number(document.querySelector('.page[data-page-id="p1"]')?.dataset.strokes ?? -1))
  const waitStrokes = (page, count) => page.waitForFunction((count) => Number(document.querySelector('.page[data-page-id="p1"]')?.dataset.strokes ?? -1) === count, count, { timeout: 15_000 }).then(() => true).catch(() => false)
  const live = (page) =>
    page.evaluate(() => {
      const canvas = document.querySelector("canvas.live-ink")
      return { remote: canvas?.dataset.remote ?? "none", pixels: window.inkPixels(canvas) }
    })
  const waitLive = (page) => page.waitForFunction(() => { const canvas = document.querySelector("canvas.live-ink"); return canvas?.dataset.remote !== undefined && canvas.dataset.remote !== "0" && window.inkPixels(canvas) > 0 }, null, { timeout: 5000 }).then(() => true).catch(() => false)

  const word = { left: 100, top: 300 }
  for (const [i, points] of wordStrokes(21, word.left, word.top).entries()) await penPath(a, "p1", points, { pointerId: 2201 + i })
  // A long underline: a point every 18 px, from 60 px left of the word to 300 px right of it.
  const underline = Array.from({ length: 21 }, (_, k) => [word.left - 60 + k * 18, word.top + 44])
  await penPath(a, "p1", underline, { pointerId: 2210 })
  const bWrote = await waitStrokes(b, 5)
  expect(bWrote, `${name}: SC-S1 B shows the 4 strokes of the word and the underline of A`, `A ${await strokes(a)}, B ${await strokes(b)}`)

  // A scribbles and keeps the pen down. B shows the zigzag as a live stroke.
  const scribble = scribblePoints(22, { left: word.left - 24, top: word.top - 6, extent: 196, band: 48, passes: 6 })
  await penPath(a, "p1", scribble, { pointerId: 2211, keepDown: true })
  const liveSeen = await waitLive(b)
  const during = await live(b)
  await shot(b, "22-scribble-live-on-b")
  await penLift(a, "p1", scribble[scribble.length - 1], { pointerId: 2211 })
  const gone = await waitStrokes(b, 1)
  const liveGone = await b.waitForFunction(() => document.querySelector("canvas.live-ink")?.dataset.remote === "0" && window.inkPixels(document.querySelector("canvas.live-ink")) === 0, null, { timeout: 5000 }).then(() => true).catch(() => false)
  const after = await live(b)
  await shot(b, "22-scribble-erased-on-b")
  expect(liveSeen && gone && liveGone && (await strokes(a)) === 1, `${name}: SC-S2 B shows the live zigzag, then the word gone and no leftover zigzag after pen up`, `live on B while A draws: ${JSON.stringify(during)}, after pen up: ${JSON.stringify(after)}, strokes A ${await strokes(a)}, B ${await strokes(b)}`)

  // An undo on A brings the word back on B.
  await a.click('[data-action="undo"]')
  const back = await waitStrokes(b, 5)
  expect(back && (await strokes(a)) === 5, `${name}: SC-S3 an Undo of the scribble on A brings the word back on B`, `strokes A ${await strokes(a)}, B ${await strokes(b)}`)
}
