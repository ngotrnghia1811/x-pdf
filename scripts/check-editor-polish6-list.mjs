import { makeTestPdf } from "../packages/editor/make-test-pdf.mjs"

// The list steps of unit 4.10: the tint of a tagged row (line 5, Q-A 2:8.5) and the space
// between folder rows (line 6, Q-A 2:8.7). `check-editor-polish6.mjs` calls them with its
// context with no hub (`makeContext`). No sync is needed: the library lives in IndexedDB.
// - P6-19 to P6-23: the tint, in Light, Dark and High contrast.
// - P6-24 and P6-25: the space and the line of a folder row, at two UI scales.

const waitReady = (page) => page.waitForSelector("body[data-ready='1']", { timeout: 20_000 })

// The color that a row shows now, as [r, g, b]. WHY a canvas: a browser serializes color-mix in
// its own way, and a canvas turns each form into plain numbers.
export const pixelOf = (page, selector) =>
  page.evaluate((selector) => {
    const node = document.querySelector(selector)
    if (!node) return null
    const context = document.createElement("canvas").getContext("2d")
    context.fillStyle = "#000000"
    context.fillStyle = getComputedStyle(node).backgroundColor
    context.fillRect(0, 0, 1, 1)
    // The fourth number is the alpha: 0 for a row with no background of its own.
    return [...context.getImageData(0, 0, 1, 1).data]
  }, selector)

export const hexOf = (page, variable) => page.evaluate((variable) => getComputedStyle(document.documentElement).getPropertyValue(variable).trim(), variable)
export const rgbOf = (hex) => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16))
export const mix = (top, ground, share) => top.map((value, i) => Math.round(value * share + ground[i] * (1 - share)))
export const near = (a, b, tolerance = 2) => a !== null && b !== null && b.every((value, i) => Math.abs((a[i] ?? 0) - value) <= tolerance)
const channel = (value) => {
  const v = value / 255
  return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
}
const luminance = ([r, g, b]) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
export const ratio = (a, b) => {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (light + 0.05) / (dark + 0.05)
}
// The text colors of a row, as [r, g, b], from the computed style of its name and its sub line.
const textOf = (page, selector) =>
  page.evaluate((selector) => {
    const read = (node) => {
      const context = document.createElement("canvas").getContext("2d")
      context.fillStyle = "#000000"
      context.fillStyle = getComputedStyle(node).color
      context.fillRect(0, 0, 1, 1)
      return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3)
    }
    const row = document.querySelector(selector)
    return { name: read(row.querySelector(".row-name")), sub: row.querySelector(".row-sub") ? read(row.querySelector(".row-sub")) : null }
  }, selector)

const TAGS = { red: "#ff3b30", green: "#34c759", blue: "#007aff" }

export async function checkListLook(name, parent, shot, kit, makeContext) {
  const { answerAsk, expect, rowMenu } = kit
  const { context } = await makeContext(parent, { width: 1024, height: 736 })
  const page = await context.newPage()
  const group = (title) => `.row.group[data-name="${title}"]`
  const file = (title) => `.row.file[data-name="${title}"]`
  const tag = async (row, color) => {
    await rowMenu(page, row, "Color tags")
    await page.click(`.menu [data-item="tag-${color}"]`)
    await page.click(".list-title")
  }
  try {
    await page.goto(parent.url().split("#")[0])
    await waitReady(page)
    await page.waitForSelector(".list-bar", { state: "visible" })

    // The list: a red folder with a blue PDF inside, a plain folder, a folder with two tags,
    // and a plain PDF inside the red folder.
    for (const title of ["Tint red", "Tint plain", "Tint two"]) {
      await page.click('[data-action="new-group"]')
      await answerAsk(page, title)
    }
    await tag(group("Tint red"), "red")
    await tag(group("Tint two"), "blue")
    await tag(group("Tint two"), "green")
    await page.click(`${group("Tint red")} .row-main`)
    await page.waitForSelector(`${group("Tint red")}.selected`)
    for (const title of ["tint-blue", "tint-plain"]) {
      await page.setInputFiles("input.file-input", { name: `${title}.pdf`, mimeType: "application/pdf", buffer: makeTestPdf({ pages: [{ lines: [title, "Some text on the page"] }] }) })
      await page.waitForSelector(file(title), { timeout: 20_000 })
    }
    await tag(file("tint-blue"), "blue")
    // The first open puts "tint-blue" into Recent, so a Recent row has a tag too.
    await page.click(`${file("tint-blue")} .row-main`)
    await page.waitForSelector('.page[data-rendered="1"]', { timeout: 20_000 })
    await page.click('[data-action="back"]')
    await page.waitForSelector(".list-bar", { state: "visible" })
    await page.waitForSelector('.recent .row.recent-row[data-name="tint-blue"]')
    // The red folder is open (a tap selected and opened it), "Tint two" is closed.
    await page.waitForSelector(file("tint-plain"))
    expect((await page.getAttribute(`${group("Tint red")} .row-main`, "aria-expanded")) === "true" && (await page.getAttribute(`${group("Tint two")} .row-main`, "aria-expanded")) === "false", `${name}: P6-19 set up: one tagged folder is open and one is closed`)

    const themes = [
      ["light", "Light"],
      ["dark", "Dark"],
      ["high-contrast", "High contrast"],
    ]
    for (const [theme, label] of themes) {
      await page.evaluate((theme) => localStorage.setItem("x-pdf.theme", JSON.stringify(theme)), theme)
      await page.reload()
      await waitReady(page)
      await page.waitForSelector(group("Tint red"))
      await page.waitForSelector(".recent .row.recent-row")
      // The selection is not saved. Select the plain folder, so that no tinted row is selected.
      await page.click(`${group("Tint plain")} .row-main`)
      await page.waitForSelector(`${group("Tint plain")}.selected`)
      const surface = rgbOf(await hexOf(page, "--surface"))
      const share = Number.parseInt(await hexOf(page, "--tint-mix"), 10) / 100
      const selectedGray = rgbOf(await hexOf(page, "--selected"))

      // P6-19. The tint is the first tag color on the mix, on folders and PDFs, in the tree, in
      // Recent and in a found list. The plain rows keep the plain ground.
      const rows = {
        "open folder, one tag": [group("Tint red"), TAGS.red],
        "closed folder, two tags (the first color: green)": [group("Tint two"), TAGS.green],
        "PDF in the tree": [file("tint-blue"), TAGS.blue],
        "PDF in Recent": [`.recent .row.recent-row[data-name="tint-blue"]`, TAGS.blue],
      }
      const seen = {}
      const failed = []
      for (const [what, [selector, color]] of Object.entries(rows)) {
        const got = await pixelOf(page, selector)
        const want = mix(rgbOf(color), surface, share)
        seen[what] = { got, want }
        if (!near(got, want)) failed.push(what)
      }
      const plainFolder = await pixelOf(page, group("Tint plain"))
      const plainFile = await pixelOf(page, file("tint-plain"))
      // WHY the red tint: "tint-plain" lies inside the open red folder, so it shows the tint of that
      // block (unit 4.11, Q-A 2:10.2 line 4). A plain row outside a block is in the steps P11-8 to P11-11.
      const plainOk = near(plainFile, mix(rgbOf(TAGS.red), surface, share))
      expect(failed.length === 0 && plainOk, `${name}: P6-19 ${label}: a tagged row has the tint of its first tag color, a plain PDF in the open tagged folder has the tint of the block`, JSON.stringify({ failed, seen, plainFile, surface, share }))
      // The folder "Tint plain" is selected now, so its ground is the selected gray.
      expect(near(plainFolder, selectedGray), `${name}: P6-20 ${label}: a selected folder shows the selected gray`, JSON.stringify({ plainFolder, selectedGray }))

      // P6-21. A selected tagged row shows the selected gray on top of the tint.
      await page.click(`${group("Tint red")} .row-main`)
      await page.waitForSelector(`${group("Tint red")}.selected`)
      const selectedTinted = await pixelOf(page, group("Tint red"))
      expect(near(selectedTinted, selectedGray), `${name}: P6-21 ${label}: a selected tagged folder shows the selected gray over the tint`, JSON.stringify({ selectedTinted, selectedGray }))
      await page.click(`${group("Tint plain")} .row-main`)
      await page.waitForSelector(`${group("Tint plain")}.selected`)

      // P6-22. The dots stay on a tinted row, one for each tag.
      const dots = await page.$$eval(`${group("Tint two")} .tag-dot`, (nodes) => nodes.map((node) => node.dataset.tag))
      expect(dots.join(",") === "green,blue", `${name}: P6-22 ${label}: a tinted row still shows one dot for each tag`, dots.join(","))

      // P6-23. The text keeps 4.5 to 1 on the tint, the name and the sub line.
      const lows = []
      for (const [what, [selector, color]] of Object.entries(rows)) {
        const ground = mix(rgbOf(color), surface, share)
        const text = await textOf(page, selector)
        const nameRatio = ratio(text.name, ground)
        const subRatio = text.sub ? ratio(text.sub, ground) : 21
        if (nameRatio < 4.5 || subRatio < 4.5) lows.push(`${what}: name ${nameRatio.toFixed(2)}, sub ${subRatio.toFixed(2)}`)
      }
      expect(lows.length === 0, `${name}: P6-23 ${label}: the name and the sub line read at 4.5 to 1 or more on the tint`, lows.join(" | "))
      await shot(page, `polish6-05-list-tint-${theme}`)
    }

    // P6-24. A folder row has 0.5rem more space above and a darker line. A PDF row keeps 56 px.
    await page.evaluate(() => localStorage.setItem("x-pdf.theme", JSON.stringify("light")))
    await page.reload()
    await waitReady(page)
    await page.waitForSelector(group("Tint red"))
    const measure = () =>
      page.evaluate(() => {
        const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize)
        const rows = [...document.querySelectorAll(".rows > .row.group")]
        // The gap above a folder row that follows another row. The first folder follows the Recent part.
        const gaps = rows.filter((row) => row.previousElementSibling?.classList.contains("row")).map((row) => row.getBoundingClientRect().top - (row.previousElementSibling?.getBoundingClientRect().bottom ?? 0))
        const folder = getComputedStyle(rows[0])
        const pdf = document.querySelector(".row.file")
        const root = getComputedStyle(document.documentElement)
        return {
          rem,
          marginTop: Number.parseFloat(folder.marginTop),
          gaps,
          folderLine: folder.borderBottomColor,
          folderLineVariable: root.getPropertyValue("--folder-line").trim(),
          rowLineVariable: root.getPropertyValue("--row-line").trim(),
          pdfHeight: pdf ? pdf.getBoundingClientRect().height : null,
          pdfMarginTop: pdf ? Number.parseFloat(getComputedStyle(pdf).marginTop) : null,
          pdfLine: pdf ? getComputedStyle(pdf).borderBottomColor : null,
        }
      })
    const at100 = await measure()
    const lineOf = (hex) => `rgb(${rgbOf(hex).join(", ")})`
    expect(at100.marginTop === at100.rem * 0.5 && at100.gaps.length >= 2 && at100.gaps.every((gap) => Math.abs(gap - at100.rem * 0.5) < 0.5) && at100.pdfMarginTop === 0 && Math.abs((at100.pdfHeight ?? 0) - (at100.rem * 3.5 + 1)) < 0.5, `${name}: P6-24 a folder row has 0.5rem more space above, and a PDF row keeps 56 px and its 1 px line`, JSON.stringify(at100))
    expect(at100.folderLine === lineOf(at100.folderLineVariable) && at100.pdfLine === lineOf(at100.rowLineVariable) && at100.folderLineVariable !== at100.rowLineVariable, `${name}: P6-24 a folder row has the darker line, and a PDF row keeps the row line`, JSON.stringify({ folder: at100.folderLine, pdf: at100.pdfLine }))
    await shot(page, "polish6-06-list-folder-space-100")

    // P6-25. The UI scale scales the space: at 150 percent it is 0.5rem of the larger text.
    await page.evaluate(() => localStorage.setItem("x-pdf.ui-scale", JSON.stringify(1.5)))
    await page.reload()
    await waitReady(page)
    await page.waitForSelector(group("Tint red"))
    const at150 = await measure()
    expect(Math.abs(at150.rem - at100.rem * 1.5) < 0.1 && at150.marginTop === at150.rem * 0.5 && at150.gaps.every((gap) => Math.abs(gap - at150.rem * 0.5) < 0.5), `${name}: P6-25 at a UI scale of 150 percent the space above a folder row is 0.5rem of the larger text`, JSON.stringify({ at100: at100.rem, at150 }))
    await shot(page, "polish6-07-list-folder-space-150")
  } finally {
    await context.close()
  }
}
