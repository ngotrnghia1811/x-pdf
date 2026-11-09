import { makeTestPdf } from "../packages/editor/make-test-pdf.mjs"
import { pageItems, pathPage, tapPage } from "./check-editor-textbox.mjs"

export async function checkSyncedItems(name, a, b, shot, { expect, cut, waitStatus }) {
  for (const page of [a, b]) {
    await page.click('[data-action="back"]')
    await page.waitForSelector(".list-bar", { state: "visible" })
  }
  const buffer = makeTestPdf({ pages: [{ lines: ["Alpha beta gamma", "Second line words"] }] })
  await a.setInputFiles("input.file-input", { name: "sync-items.pdf", mimeType: "application/pdf", buffer })
  for (const page of [a, b]) {
    await page.waitForSelector('.row.file[data-name="sync-items"] .row-main', { timeout: 20_000 })
    await page.click('.row.file[data-name="sync-items"] .row-main')
    await page.waitForSelector('.page[data-rendered="1"]', { timeout: 20_000 })
    for (const [panel, action] of [[".side-panel", "side-panel"], [".tool-panel", "tool-panel"]]) {
      if (await page.locator(panel).isVisible()) await page.click(`[data-action="${action}"]`)
    }
  }
  const waitItems = async (page, value) => page.waitForFunction((value) => document.querySelector('.page[data-page-id="p1"]')?.dataset.items === value, value, { timeout: 20_000 }).then(() => true).catch(() => false)
  await a.click('[data-tool="text"]')
  await tapPage(a, "p1", [0.2, 0.4], 201)
  await a.keyboard.type("Shared text")
  const liveText = await waitItems(b, "text")
  await b.click('[data-tool="text"]')
  await tapPage(b, "p1", [0.21, 0.405], 202)
  expect(liveText && await b.inputValue(".text-edit") === "Shared text", `${name}: 20a B sees A typing before A closes its text box`)
  // Edit the same nested Y.Text while B's sockets are cut.
  cut.on = true
  for (const ws of cut.sockets) await ws.close({ code: 1000, reason: "item merge check" })
  await waitStatus(b, "offline", ".pdf-view", 5000)
  await a.fill(".text-edit", "A Shared text")
  await b.fill(".text-edit", "Shared text B")
  cut.on = false
  const merged = await b.waitForFunction(() => document.querySelector(".text-edit")?.value === "A Shared text B", null, { timeout: 25_000 }).then(() => true).catch(() => false)
  const mergedA = await a.inputValue(".text-edit")
  expect(merged && mergedA === "A Shared text B", `${name}: 20b offline typing in the same box merges on both devices`, `A ${mergedA}, B ${await b.inputValue(".text-edit")}`)
  for (const page of [a, b]) await tapPage(page, "p1", [0.8, 0.8], 203)
  await b.click('[data-action="undo"]')
  await a.waitForTimeout(350)
  await tapPage(a, "p1", [0.21, 0.405], 204)
  expect(await a.inputValue(".text-edit") === "A Shared text", `${name}: 20c B's Undo removes only B's typing, not A's typing`)
  await tapPage(a, "p1", [0.8, 0.8], 205)
  await a.click('[data-tool="comment"]')
  await tapPage(a, "p1", [0.55, 0.55], 206)
  await a.keyboard.type("Live comment, tiếng Việt")
  const commentSeen = await waitItems(b, "text,note")
  await b.click(".note-icon")
  expect(commentSeen && await b.inputValue(".comment-edit") === "Live comment, tiếng Việt", `${name}: 20d B sees the Unicode comment while A is typing`)
  await shot(b, "20-live-comment")
  for (const page of [a, b]) await tapPage(page, "p1", [0.8, 0.8], 207)
  await a.click('[data-tool="select-text"]')
  await pathPage(a, "p1", [[80 / 612, 90 / 792], [170 / 612, 128 / 792]], 208)
  const highlightSeen = await waitItems(b, "text,note,hl")
  expect(highlightSeen, `${name}: 20e a snapped text highlight syncs to B`, await pageItems(b, "p1"))
  // Saved text, words and note survive a reload of a separate browser store.
  await b.reload()
  await b.waitForSelector('.page[data-rendered="1"]', { timeout: 20_000 })
  expect(await waitItems(b, "text,note,hl"), `${name}: 20f B keeps all item kinds after a reload`)
  for (const [kind, selector] of [["text", ".text-edit"], ["comment", ".comment-edit"]]) {
    for (const page of [a, b]) {
      await page.click(`[data-tool="${kind}"]`)
      if (kind === "text") await tapPage(page, "p1", [0.21, 0.405], 209)
      else await page.click(".note-icon")
    }
    const base = await a.inputValue(selector)
    await a.locator(selector).evaluate((field) => field.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true })))
    await b.fill(selector, base + " REMOTE")
    await b.waitForTimeout(350)
    await a.locator(selector).evaluate((field, base) => {
      field.value = base + " ấ"
      field.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertCompositionText", isComposing: true, data: "ấ" }))
      field.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "ấ" }))
    }, base)
    const composed = await b.waitForFunction((selector) => {
      const value = document.querySelector(selector)?.value ?? ""
      return value.includes("REMOTE") && value.includes("ấ")
    }, selector, { timeout: 10_000 }).then(() => true).catch(() => false)
    expect(composed && (await a.inputValue(selector)).includes("REMOTE"), `${name}: 20g ${kind} composition keeps a simultaneous remote edit`, await b.inputValue(selector))
    for (const page of [a, b]) await tapPage(page, "p1", [0.8, 0.8], 210)
  }
  // 20h. Unit 4.2: the My notes count on B follows a comment that A deletes (Q-A 19.2 line 4).
  // Both the text box and the comment hold "REMOTE" after step 20g.
  const noteCount = (page) => page.evaluate(() => document.querySelector(".search-count")?.textContent?.trim() ?? "")
  const waitNoteCount = (page, total) => page.waitForFunction((total) => new RegExp(`^\\d+ of ${total}$`).test(document.querySelector(".search-count")?.textContent?.trim() ?? ""), total, { timeout: 10_000 }).then(() => true).catch(() => false)
  await b.click('[data-action="tool-panel"]')
  await b.click('.search-mode[data-mode="notes"]')
  await b.fill(".search-field", "remote")
  const twoNotes = await waitNoteCount(b, 2)
  const before20h = await noteCount(b)
  await a.click(".note-icon")
  await a.click('[data-action="comment-delete"]')
  const oneNote = await waitNoteCount(b, 1)
  expect(twoNotes && oneNote, `${name}: 20h the My notes count on B follows a comment that A deletes`, `before ${before20h}, after ${await noteCount(b)}`)
  await b.fill(".search-field", "")
  await b.click('.search-mode[data-mode="pdf"]')
  await b.click('[data-action="tool-panel"]')
}
