import { makeTestPdf } from "../packages/editor/make-test-pdf.mjs"
import { hexOf, mix, near, pixelOf, ratio, rgbOf } from "./check-editor-polish6-list.mjs"

// The list steps of unit 4.11 part 1, lines 4 to 6 (Q-A 2:10.2). X_PDF_CHECK_ONLY=tint runs them alone.
// - P11-8: an open tagged folder tints one block, and a row with its own tag shows its own tint.
// - P11-9: a closed tagged folder tints only its row. Rows outside a block stay plain.
// - P11-10: the selected gray stays on top of the tint.
// - P11-11: a Recent row shows only its own tint.
// - P11-12: a tagged folder icon takes its first tag color and reads at 3 to 1. An untagged one stays blue.
//
// The list: "Block red" (red, open) holds "Inner plain" (open), "Inner green" (green, open), and the
// PDFs "own-blue" (blue) and "plain-in". "Inner plain" holds "deep-plain". "Inner green" holds
// "deep-green". "Closed red" (red, closed) holds "hidden-pdf". "Outside" and "outside-pdf" are plain.

const waitReady = (page) => page.waitForSelector("body[data-ready='1']", { timeout: 20_000 })
const TAGS = { red: "#ff3b30", green: "#34c759", blue: "#007aff" }

// The text color of an element, as [r, g, b]. WHY a canvas: a browser serializes colors in its own way.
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

export async function checkTintBlock(name, parent, shot, kit, makeContext) {
  const { answerAsk, expect, rowMenu } = kit
  const { context } = await makeContext(parent, { width: 1024, height: 736 })
  const page = await context.newPage()
  const group = (title) => `.rows > .row.group[data-name="${title}"]`
  const file = (title) => `.rows > .row.file[data-name="${title}"]`
  const tag = async (row, color) => {
    await rowMenu(page, row, "Color tags")
    await page.click(`.menu [data-item="tag-${color}"]`)
    await page.click(".list-title")
  }
  const addPdf = async (title) => {
    await page.setInputFiles("input.file-input", { name: `${title}.pdf`, mimeType: "application/pdf", buffer: makeTestPdf({ pages: [{ lines: [title, "Some text on the page"] }] }) })
    await page.waitForSelector(file(title), { timeout: 20_000 })
  }
  // WHY the check: a tap on a selected folder closes it and clears the selection.
  const select = async (title) => {
    if (!(await page.locator(`${group(title)}.selected`).count())) await page.click(`${group(title)} .row-main`)
    await page.waitForSelector(`${group(title)}.selected`)
    if ((await page.getAttribute(`${group(title)} .row-main`, "aria-expanded")) !== "true") throw new Error(`${title} is selected but closed`)
  }
  try {
    await page.goto(parent.url().split("#")[0])
    await waitReady(page)
    await page.waitForSelector(".list-bar", { state: "visible" })

    // The list. New PDFs go to the selected folder.
    for (const title of ["Block red", "Outside", "Closed red"]) {
      await page.click('[data-action="new-group"]')
      await answerAsk(page, title)
    }
    await tag(group("Block red"), "red")
    await tag(group("Closed red"), "red")
    await rowMenu(page, group("Block red"), "New subgroup")
    await answerAsk(page, "Inner plain")
    await rowMenu(page, group("Block red"), "New subgroup")
    await answerAsk(page, "Inner green")
    if ((await page.getAttribute(`${group("Block red")} .row-main`, "aria-expanded")) !== "true") await page.click(`${group("Block red")} .row-main`)
    await page.waitForSelector(group("Inner green"))
    await tag(group("Inner green"), "green")
    await select("Block red")
    for (const title of ["own-blue", "plain-in"]) await addPdf(title)
    await tag(file("own-blue"), "blue")
    await select("Inner plain")
    await addPdf("deep-plain")
    await select("Inner green")
    await addPdf("deep-green")
    await select("Closed red")
    await addPdf("hidden-pdf")
    // A second tap closes the folder and clears the selection, so the next PDF goes to the top level.
    await page.click(`${group("Closed red")} .row-main`)
    await page.waitForSelector(`${group("Closed red")}:not(.selected)`)
    await addPdf("outside-pdf")
    const open = async (title) => (await page.getAttribute(`${group(title)} .row-main`, "aria-expanded")) === "true"
    expect((await open("Block red")) && (await open("Inner plain")) && (await open("Inner green")) && !(await open("Closed red")) && (await page.locator(file("hidden-pdf")).count()) === 0, `${name}: P11-7 set up: three folders are open, "Closed red" is closed and hides its PDF`)

    const themes = [
      ["light", "Light"],
      ["dark", "Dark"],
      ["high-contrast", "High contrast"],
    ]
    for (const [theme, label] of themes) {
      await page.evaluate((theme) => localStorage.setItem("x-pdf.theme", JSON.stringify(theme)), theme)
      await page.reload()
      await waitReady(page)
      await page.waitForSelector(group("Block red"))
      await page.waitForSelector(file("deep-green"))
      const surface = rgbOf(await hexOf(page, "--surface"))
      const share = Number.parseInt(await hexOf(page, "--tint-mix"), 10) / 100
      const selectedGray = rgbOf(await hexOf(page, "--selected"))
      const tinted = (color) => mix(rgbOf(color), surface, share)

      // P11-8: the block. [selector, color, own]
      const rows = {
        "open red folder": [group("Block red"), TAGS.red, true],
        "plain folder in the red block": [group("Inner plain"), TAGS.red, false],
        "PDF in a plain folder in the red block": [file("deep-plain"), TAGS.red, false],
        "plain PDF in the red block": [file("plain-in"), TAGS.red, false],
        "PDF with its own blue tag in the red block": [file("own-blue"), TAGS.blue, true],
        "green folder in the red block": [group("Inner green"), TAGS.green, true],
        "PDF in the green folder": [file("deep-green"), TAGS.green, false],
        "closed red folder": [group("Closed red"), TAGS.red, true],
      }
      const failed = []
      const seen = {}
      for (const [what, [selector, color, own]] of Object.entries(rows)) {
        const got = await pixelOf(page, selector)
        const from = await page.getAttribute(selector, "data-tint-from")
        seen[what] = { got, want: tinted(color), from }
        if (!near(got, tinted(color)) || (own ? from !== null : from !== "folder")) failed.push(what)
      }
      expect(failed.length === 0, `${name}: P11-8 ${label}: an open tagged folder tints its row and every row inside it, a row with its own tag shows its own tint`, JSON.stringify({ failed, seen, surface, share }))

      // P11-9: a closed folder tints only its row. The rows outside a block have no background.
      const outsideFolder = await pixelOf(page, group("Outside"))
      const outsidePdf = await pixelOf(page, file("outside-pdf"))
      const tintedRows = await page.locator(".rows > .row[data-tint]").count()
      expect(outsideFolder !== null && outsideFolder[3] === 0 && outsidePdf !== null && outsidePdf[3] === 0 && tintedRows === Object.keys(rows).length, `${name}: P11-9 ${label}: rows outside a block stay plain, and the tinted rows are the ${Object.keys(rows).length} rows of the blocks`, JSON.stringify({ outsideFolder, outsidePdf, tintedRows }))
      await shot(page, `visual-issues-04-tint-block-${theme}`)

      // P11-10: the selected gray stays on top. A row of the block and the block folder itself.
      await select("Inner plain")
      const selectedInner = await pixelOf(page, group("Inner plain"))
      const mate = await pixelOf(page, file("deep-plain"))
      await select("Block red")
      const selectedBlock = await pixelOf(page, group("Block red"))
      const mateAfter = await pixelOf(page, file("plain-in"))
      expect(near(selectedInner, selectedGray) && near(mate, tinted(TAGS.red)) && near(selectedBlock, selectedGray) && near(mateAfter, tinted(TAGS.red)), `${name}: P11-10 ${label}: a selected row shows the selected gray over the tint, and the other rows keep the tint`, JSON.stringify({ selectedInner, mate, selectedBlock, mateAfter, selectedGray }))

      // P11-12: the folder icon. WHY a reload: it clears the selection and keeps the open folders.
      const iconOf = (title) => colorOf(page, `${group(title)} .row-icon`)
      await page.reload()
      await waitReady(page)
      await page.waitForSelector(group("Block red"))
      await page.waitForSelector(file("deep-green"))
      const blue = rgbOf(await hexOf(page, "--icon"))
      const redIcon = rgbOf(await hexOf(page, "--tag-icon-red"))
      const greenIcon = rgbOf(await hexOf(page, "--tag-icon-green"))
      const icons = { block: await iconOf("Block red"), inner: await iconOf("Inner plain"), green: await iconOf("Inner green"), closed: await iconOf("Closed red"), outside: await iconOf("Outside") }
      const reads = []
      for (const [title, key] of [["Block red", "block"], ["Inner green", "green"], ["Closed red", "closed"]]) {
        const ground = await pixelOf(page, group(title))
        // WHY 0.85: the icon is drawn at 85 percent opacity.
        const drawn = mix(icons[key], ground.slice(0, 3), 0.85)
        reads.push(`${title} ${ratio(drawn, ground.slice(0, 3)).toFixed(2)}`)
        if (ratio(drawn, ground.slice(0, 3)) < 3) reads.push(`LOW ${title}`)
      }
      expect(near(icons.block, redIcon, 1) && near(icons.closed, redIcon, 1) && near(icons.green, greenIcon, 1) && near(icons.inner, blue, 1) && near(icons.outside, blue, 1) && !reads.some((text) => text.startsWith("LOW")), `${name}: P11-12 ${label}: a tagged folder icon has its first tag color and reads at 3 to 1 or more, an untagged folder icon stays blue`, JSON.stringify({ icons, redIcon, greenIcon, blue, reads }))
      await shot(page, `visual-issues-05-folder-icons-${theme}`)
    }

    // P11-11: a Recent row shows only its own tint. "deep-plain" is in the red block and has no tag.
    await page.evaluate(() => localStorage.setItem("x-pdf.theme", JSON.stringify("light")))
    await page.reload()
    await waitReady(page)
    await page.waitForSelector(file("deep-plain"))
    for (const title of ["deep-plain", "own-blue"]) {
      await page.click(`${file(title)} .row-main`)
      await page.waitForSelector('.page[data-rendered="1"]', { timeout: 20_000 })
      await page.click('[data-action="back"]')
      await page.waitForSelector(".list-bar", { state: "visible" })
    }
    await page.waitForSelector('.recent .row.recent-row[data-name="deep-plain"]')
    const surface = rgbOf(await hexOf(page, "--surface"))
    const share = Number.parseInt(await hexOf(page, "--tint-mix"), 10) / 100
    const recentPlain = await pixelOf(page, '.recent .row.recent-row[data-name="deep-plain"]')
    const recentPlainTint = await page.getAttribute('.recent .row.recent-row[data-name="deep-plain"]', "data-tint")
    const recentBlue = await pixelOf(page, '.recent .row.recent-row[data-name="own-blue"]')
    const treeStill = await pixelOf(page, file("deep-plain"))
    expect(recentPlain !== null && recentPlain[3] === 0 && recentPlainTint === null && near(recentBlue, mix(rgbOf(TAGS.blue), surface, share)) && near(treeStill, mix(rgbOf(TAGS.red), surface, share)), `${name}: P11-11 a Recent row shows only its own tint (a PDF with no tag has none, a blue PDF is blue), while the same PDF in the tree keeps the block tint`, JSON.stringify({ recentPlain, recentPlainTint, recentBlue, treeStill }))
    await shot(page, "visual-issues-06-tint-recent-light")
  } finally {
    await context.close()
  }
}
