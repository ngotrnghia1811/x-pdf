import { copyFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs"
import path from "node:path"
import { execFile } from "node:child_process"
import { promisify } from "node:util"

const exec = promisify(execFile)

export async function checkDesktopMarkdown(A, B, kit) {
  const { base, logDir, library, selectGroup, answerAsk, openPdf, until, expect, shot } = kit
  const page = A.page
  await library(page)
  await page.click('[data-action="new-group"]')
  await answerAsk(page, "Markdown imports")
  await selectGroup(page, "Markdown imports")
  const sampleDir = path.join(base, "Markdown sample's folder")
  mkdirSync(path.join(sampleDir, "assets"), { recursive: true })
  const png = await page.evaluate(() => {
    const canvas = document.createElement("canvas")
    canvas.width = 240
    canvas.height = 80
    const ctx = canvas.getContext("2d")
    ctx.fillStyle = "#1e6ebe"
    ctx.fillRect(0, 0, 120, 80)
    ctx.fillStyle = "#d26428"
    ctx.fillRect(120, 0, 120, 80)
    return canvas.toDataURL("image/png").split(",")[1]
  })
  writeFileSync(path.join(sampleDir, "assets", "linked.png"), Buffer.from(png, "base64"))
  const markdown = [
    "# Markdown sample", "", "Tiếng Việt: đồng bộ ghi chú.", "",
    "- **Purpose:** keep the weekly review look.", "", "```python", 'print("Linked picture")', "```", "",
    "```text", "┌────────┐", "│ x-pdf  │", "└────────┘", "```", "",
    "![Linked picture](assets/linked.png)", "", "![Missing picture](assets/missing.png)", "",
    "![1.00](assets/linked.png)", "", '<img src="assets/linked.png" alt="1.00" width="240">', "",
    "\\newpage", "", "# Diagram", "", "```mermaid", "flowchart LR", '  A[Mac] --> B["Hub sync"]', "  B --> C[iPad]", "```", "",
  ].join("\n")
  // WHY: the .md file sits in "notes" and its pictures in the parent "assets" folder, like a x-editor post in BLOGPOST with blog-figures at the top.
  mkdirSync(path.join(sampleDir, "notes"), { recursive: true })
  const source = path.join(sampleDir, "notes", "sample.md")
  writeFileSync(source, markdown)

  await page.click('[data-action="add-menu"]')
  const entries = await page.locator(".menu .menu-item").allTextContents()
  expect(entries.join("|") === "Add PDF|New notebook|Import Markdown", "MD1 the Mac + menu has Import Markdown below Add PDF and New notebook", entries.join(" | "))
  await page.keyboard.press("Escape")
  const menu = await A.app.evaluate(({ Menu }) => {
    const item = Menu.getApplicationMenu().items.find((entry) => entry.label === "File")?.submenu?.items.find((entry) => entry.label === "Import Markdown…")
    return item ? { label: item.label, accelerator: item.accelerator } : null
  })
  expect(menu?.accelerator === "Shift+CmdOrCtrl+O", "MD2 File > Import Markdown has Cmd+Shift+O", JSON.stringify(menu))

  // WHY: replace only the native picker. Conversion, IPC, storage and the folder link stay real.
  await A.app.evaluate(({ dialog }, file) => {
    globalThis.xPdfOriginalMarkdownDialog = dialog.showOpenDialog
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] })
  }, source)
  try {
    await page.click('[data-action="add-menu"]')
    await page.click('.menu-item[data-item="import-markdown"]')
    await page.waitForSelector(".markdown-note:not([hidden])")
    const busy = await page.textContent(".markdown-note")
    expect(busy === "Importing sample.md…", "MD3 a small note shows the current import", busy)
    // WHY: the same path must stay blocked until the first import has ended.
    await A.app.evaluate(({ Menu }) => {
      Menu.getApplicationMenu().items.find((entry) => entry.label === "File").submenu.items.find((entry) => entry.label === "Import Markdown…").click()
    })
    await page.waitForSelector(".markdown-note", { state: "hidden", timeout: 130000 })
    const note = await page.textContent("#message")
    const first = path.join(A.folder, "Markdown imports", "sample.pdf")
    const saved = await until(() => existsSync(first), 20000)
    expect(saved && (await page.locator('.row.file[data-name="sample"]').count()) === 1 && !existsSync(path.join(A.folder, "Markdown imports", "sample 2.pdf")), "MD4 real IPC adds sample.pdf to the selected group and blocks the duplicate", note)
    expect(/1 missing or unreadable picture/.test(note), "MD5 the result names one missing picture", note)
    if (!saved) throw new Error(note)
    const text = (await exec("pdftotext", ["-layout", first, "-"])).stdout.normalize("NFC")
    expect(text.includes("Markdown sample") && text.includes("Tiếng Việt: đồng bộ ghi chú.") && text.includes("Hub sync"), "MD6 pdftotext finds the heading, Vietnamese text and vector Mermaid labels", text.replace(/\s+/g, " ").slice(0, 360))
    const images = (await exec("pdfimages", ["-list", first])).stdout
    expect(/^\s*1\s+\d+\s+image\s+240\s+80\s/m.test(images), "MD7 pdfimages finds the linked PNG", images.trim())
    // WHY: MD6 also passes when a failed diagram stays as code, because the code holds the same labels. This line fails then.
    expect(!/Mermaid/.test(note) && !text.includes("flowchart LR"), "MD16 the Mermaid block is drawn as a diagram, not kept as code", note)
    const pictures = (images.match(/\bimage\s+240\s+80\b/g) || []).length
    expect(pictures >= 3, "MD14 the pictures in a parent folder and the raw img tag show: 3 pictures expected", `${pictures} pictures\n${images.trim()}`)
    expect(!/1\.00/.test(text), "MD15 a caption that is only a number is not printed", text.replace(/\s+/g, " ").slice(0, 360))

    await A.app.evaluate(({ Menu }) => {
      Menu.getApplicationMenu().items.find((entry) => entry.label === "File").submenu.items.find((entry) => entry.label === "Import Markdown…").click()
    })
    await page.waitForSelector(".markdown-note:not([hidden])")
    await page.waitForSelector(".markdown-note", { state: "hidden", timeout: 130000 })
    const second = path.join(A.folder, "Markdown imports", "sample 2.pdf")
    expect(await until(() => existsSync(second), 20000), "MD8 a second import becomes sample 2.pdf")
    expect(await until(() => existsSync(path.join(B.folder, "Markdown imports", "sample.pdf")), 30000), "MD9 the imported PDF syncs to the second Mac")

    // WHY: keep the exact fixture and bytes for visual inspection and the separate Python check.
    const kept = path.join(logDir, "markdown-sample")
    mkdirSync(path.join(kept, "assets"), { recursive: true })
    copyFileSync(source, path.join(kept, "sample.md"))
    copyFileSync(path.join(sampleDir, "assets", "linked.png"), path.join(kept, "assets", "linked.png"))
    copyFileSync(first, path.join(logDir, "desktop-A-markdown-sample.pdf"))
    await openPdf(page, "sample")
    for (const [panel, action] of [[".side-panel", "side-panel"], [".tool-panel", "tool-panel"]]) {
      if (await page.locator(panel).isVisible()) await page.click(`[data-action="${action}"]`)
    }
    await shot(page, "A-markdown-page-1")
    await page.click('[data-action="page-number"]')
    await page.fill(".page-input", "2")
    await page.press(".page-input", "Enter")
    await page.waitForSelector('.page[data-page="2"][data-rendered="1"]')
    await shot(page, "A-markdown-mermaid")
    expect(true, "MD10 screenshots and the sample PDF saved", path.join(logDir, "desktop-A-markdown-sample.pdf"))
    await library(page)
    await selectGroup(page, "Markdown imports")
    const droppedSource = path.join(sampleDir, "dropped.markdown")
    copyFileSync(source, droppedSource)
    const cdp = await page.context().newCDPSession(page)
    try {
      const data = { items: [], files: [droppedSource], dragOperationsMask: 1 }
      for (const type of ["dragEnter", "dragOver", "drop"]) await cdp.send("Input.dispatchDragEvent", { type, x: 100, y: 180, data })
      await page.waitForSelector(".markdown-note:not([hidden])")
      await page.waitForSelector(".markdown-note", { state: "hidden", timeout: 130000 })
      expect(await until(() => existsSync(path.join(A.folder, "Markdown imports", "dropped.pdf")), 20000), "MD11 a real dropped .markdown file resolves its disk path through the preload", await page.textContent("#message"))
    } finally { await cdp.detach() }
    await A.app.evaluate(({ dialog }, file) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] }) }, path.join(sampleDir, "absent.md"))
    await A.app.evaluate(({ Menu }) => {
      Menu.getApplicationMenu().items.find((entry) => entry.label === "File").submenu.items.find((entry) => entry.label === "Import Markdown…").click()
    })
    const failed = await until(async () => (await page.textContent("#message")).startsWith("Markdown import failed\n"), 10000)
    expect(failed && !(await page.locator('.row.file[data-name="absent"]').count()), "MD12 a failed import shows its error in the page and adds no PDF", await page.textContent("#message"))
  } finally {
    await A.app.evaluate(({ dialog }) => { dialog.showOpenDialog = globalThis.xPdfOriginalMarkdownDialog })
  }
}
