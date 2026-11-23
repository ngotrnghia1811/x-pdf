import { ROUND, closeSettings, dragWith, editorCanvas, editorOpen, openSettingsTab, rectOf, reportsOnHub, toastText, waitFor } from "./check-editor-visual-issues-kit.mjs"

// The steps D11-1 to D11-5 of unit 4.11 in the real Mac app (Q-A 2:10.4 line 2, "the Mac app page reaches
// the hub on the plain port with the origin x-pdf://app"). The app runs on a temp hub folder (A.hubData).
//
// WHY here and not only in the browser check: the page of the Mac app has a Content-Security-Policy
// (app-protocol.ts: img-src 'self' data: blob:, connect-src the hub only). The picture capture and the
// report send must work under it. The real hub data folder is never used.

export async function checkDesktopVisualIssues(app, { expect, shot }) {
  const page = app.page
  const hubData = app.hubData

  // D11-1: the round button on the file list.
  const box = await rectOf(page, ROUND)
  const window = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }))
  const exact = box && Math.abs(box.width - 40) < 0.5 && Math.abs(box.height - 40) < 0.5 && Math.abs(window.width - (box.x + box.width) - 16) < 0.5 && Math.abs(window.height - (box.y + box.height) - 16) < 0.5
  expect(Boolean(exact), "D11-1 the Mac app shows the round button, 40 x 40 px, 16 px from the bottom and right", JSON.stringify({ box, window }))

  // D11-2: a drag on the page gives the picture under the policy of the app.
  const before = reportsOnHub(hubData).length
  await page.click(ROUND)
  await page.waitForSelector(".issue-layer")
  const area = { x: 60, y: 90, width: 360, height: 240 }
  await dragWith(page, "mouse", [area.x, area.y], [area.x + area.width, area.y + area.height])
  const opened = await waitFor(async () => (await editorOpen(page)) || /failed/.test(await toastText(page)), 45_000)
  const canvas = opened && (await editorOpen(page)) ? await editorCanvas(page) : null
  // WHY a ratio: the screen of the Mac has 2 pixels for each CSS pixel. The picture then has up to 2 times the size of the area.
  const ratio = canvas ? canvas.width / area.width : 0
  expect(Boolean(canvas) && ratio >= 1 && ratio <= 2 && Math.abs(canvas.height - area.height * ratio) <= 1.5, "D11-2 a drag in the Mac app gives the picture of the area", canvas ? `${canvas.width}x${canvas.height}, ratio ${ratio}` : `no editor, toast "${await toastText(page)}", problems ${app.problems.slice(0, 2).join(" | ")}`)
  if (!canvas) return

  // D11-3: the red pen, the comment and Send issue. The report reaches the hub on the plain port.
  const sketch = await rectOf(page, "dialog.issue-editor canvas")
  await dragWith(page, "mouse", [sketch.x + sketch.width * 0.2, sketch.y + sketch.height * 0.3], [sketch.x + sketch.width * 0.8, sketch.y + sketch.height * 0.7])
  await shot(page, "visual-issues-A-editor")
  const comment = "The Mac app picture check."
  await page.fill('dialog.issue-editor [data-field="issue-comment"]', comment)
  await page.click('dialog.issue-editor [data-action="issue-send"]')
  await page.waitForSelector("dialog.issue-editor", { state: "detached", timeout: 30_000 })
  const toast = await toastText(page)
  const arrived = await waitFor(() => reportsOnHub(hubData).length === before + 1, 15_000)
  const stored = reportsOnHub(hubData).at(-1)
  const png = stored?.picture
  const isPng = Boolean(png) && png.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  expect(toast === "Issue sent. Thank you." && arrived && stored.files.join(",") === "picture.png,report.json" && stored.report.comment === comment && stored.report.screen === "File list" && stored.report.status === "Open" && isPng, "D11-3 Send issue in the Mac app shows the toast and the hub stores the report and its PNG", `toast "${toast}", reports ${reportsOnHub(hubData).length} (was ${before}), ${JSON.stringify(stored?.report)}`)

  // D11-4: the Settings tab shows the report with its picture (a blob address, allowed by the policy).
  await openSettingsTab(page)
  const listed = await waitFor(async () => (await page.locator(".issue-card").count()) > 0, 15_000)
  if (!listed) {
    await shot(page, "visual-issues-A-settings-empty")
    expect(false, "D11-4 the Visual issues tab of the Mac app lists the report", (await page.textContent('.settings-body[data-section="issues"]').catch(() => "")) ?? "")
    return
  }
  const loaded = await waitFor(() => page.evaluate(() => [...document.querySelectorAll(".issue-card img")].some((img) => img.complete && img.naturalWidth > 0)), 10_000)
  await shot(page, "visual-issues-A-settings")
  expect(loaded, "D11-4 the Visual issues tab of the Mac app shows the picture of a report")

  // D11-5: Mark resolved.
  const id = stored.id
  await page.fill(`.issue-card[data-id="${id}"] [data-field="issue-note"]`, "Fixed in the Mac app check.")
  await page.click(`.issue-card[data-id="${id}"] [data-action="issue-resolve"]`)
  await page.waitForSelector(`.issue-card[data-id="${id}"][data-status="Resolved"]`, { timeout: 10_000 })
  const resolved = reportsOnHub(hubData).find((r) => r.id === id)?.report
  expect(resolved?.status === "Resolved" && resolved.resolution?.note === "Fixed in the Mac app check.", "D11-5 Mark resolved in the Mac app saves the note on the hub", JSON.stringify(resolved?.resolution))
  await closeSettings(page)
}
