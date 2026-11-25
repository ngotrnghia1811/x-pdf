import { createHash } from "node:crypto"
import { makeTestPdf } from "../packages/editor/make-test-pdf.mjs"
import { openApp, until } from "./check-editor-diagrams.mjs"

// The steps of the content search in the file list (unit 4.13 part 3, Q-A 2:17.4, Q-A 2:18.2, Q-A 2:18.3).
// `X_PDF_CHECK_ONLY=list-search` runs them alone.
// Each browser runs two windows: the iPad mini 5 (1024 x 736) and the M1 iPad (1590 x 1160).
// - LSR-0: the switch "Names" and "Content" sits under the search box. Names is the default.
// - LSR-1: the Content switch reads the PDFs in the background and shows the line "Reading the text of N of M PDFs".
// - LSR-2: one row for each PDF with a match, with its group path and the number of matches. Up to 3 lines with the
//   word in bold. PDFs with the most matches come first.
// - LSR-3: case and accents do not count. A scanned PDF with no text gives no match, and Names still finds its name.
// - LSR-4: the color dots filter the results.
// - LSR-5: a tap on a line opens the PDF at that page. The tool panel search shows the word and marks it.
// - LSR-6: each device keeps its own switch. A reload keeps it, and a second device reads its own copy of the text.
// - LSR-7: the stored text: its own IndexedDB database, one record for each PDF. The check prints the size.
// - LSR-8: the search works with no network.
// - LSR-9 and LSR-10: a deleted page is not searched, and the text of a PDF leaves after Empty Trash, not before.
//
// All on throwaway data: the hub of check-editor.mjs and two contexts (two devices).

const WINDOWS = [
  { width: 1024, height: 736 },
  { width: 1590, height: 1160 },
]
// WHY: the floating bar of the PDF view is on, like in the daily use.
const FLOATING = `if (!localStorage.getItem("x-pdf.floating-toolbar")) localStorage.setItem("x-pdf.floating-toolbar", JSON.stringify({ enabled: true, x: 0.5, y: 0.02 }))`
// WHY: the reading line is short. A watcher in the page keeps every text of it, so that the check can prove it
// showed and that a reload does not read again. A reload runs this script again, so the list starts empty.
const WATCH = `window.__reading = []
new MutationObserver(() => {
  const line = document.querySelector(".content-status")
  const text = line && !line.hidden ? line.textContent : ""
  if (text.startsWith("Reading the text") && window.__reading[window.__reading.length - 1] !== text) window.__reading.push(text)
}).observe(document, { subtree: true, childList: true, characterData: true, attributes: true })`
// WHY: a PDF must never be read twice. This watcher keeps the fingerprint of each text that the page writes
// to the text store. After a reload, the check proves that no stored PDF got a new write.
const PUTS = `window.__puts = []
{
  const put = IDBObjectStore.prototype.put
  IDBObjectStore.prototype.put = function (value, key) {
    if (this.name === "texts" && value && value.sha) window.__puts.push(value.sha)
    return put.call(this, value, key)
  }
}`

const file = (title) => `.rows > .row.file[data-name="${title}"]`
const group = (title) => `.rows > .row.group[data-name="${title}"]`
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

// The test PDFs. The stored record of a PDF has the SHA-256 of its bytes as its key. WHY: the check finds the
// record of each test PDF by that key, even when other steps left more PDFs in the hub.
// WHY rare words (zanzibar, lantern, facade, souffle, crepe, qwerty): the full check leaves other PDFs in the hub,
// and some of them hold the words cafe and creme. A common word would find those PDFs too.
const lines = (...text) => ({ lines: text })
const atlasPages = Array.from({ length: 40 }, (_, index) => {
  const number = index + 1
  if (number === 1) return lines("Atlas 40 first page")
  if (number === 27) return lines(`Atlas page ${number}`, "The zanzibar lantern is lit")
  if (number === 33) return lines(`Atlas page ${number}`, "Zanzibar at night")
  return lines(`Atlas page ${number}`)
})
const entryOf = (title, pages) => {
  const buffer = makeTestPdf({ pages })
  return { title, pages, buffer, sha: createHash("sha256").update(buffer).digest("hex") }
}
const PDFS = [
  entryOf("Atlas 40", atlasPages),
  entryOf("Five 5", [1, 2, 3, 4, 5].map((n) => lines(`Five 5 page ${n}`, `Zanzibar port ${n}`))),
  entryOf("Notes A", [lines("Notes A first page", "Zanzibar note")]),
  entryOf("Menu card", [lines("Menu card first page", "Façade du Soufflé", "Crêpe Suzette")]),
  entryOf("Plain", [lines("Plain first page", "Qwerty special here")]),
  entryOf("Scan only", [lines(), lines()]),
]
const MARKET = entryOf("Market", [lines("Market first page", "Zanzibar market", "Zanzibar spice stall", "Zanzibar clove farm")])
const ALL = [...PDFS, MARKET]
const pdfOf = (entry) => ({ name: `${entry.title}.pdf`, mimeType: "application/pdf", buffer: entry.buffer })

// ---- Reading the list -------------------------------------------------------------

// Every content result: the name, the group path, the match count and the lines.
const hitsOf = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll(".content-hit")].map((hit) => ({
      name: hit.querySelector(".row-name")?.textContent ?? "",
      path: hit.querySelector(".row-path")?.textContent ?? "",
      matches: hit.querySelector(".row-matches")?.textContent ?? "",
      lines: [...hit.querySelectorAll(".content-line")].map((line) => {
        const box = line.getBoundingClientRect()
        const word = line.querySelector("strong")
        return { page: line.querySelector(".content-page")?.textContent ?? "", view: line.dataset.view ?? "", word: word?.textContent ?? "", weight: word ? Number(getComputedStyle(word).fontWeight) : 0, text: line.querySelector(".content-text")?.textContent ?? "", height: box.height, left: box.left, right: box.right }
      }),
    })),
  )

const modeState = (page) =>
  page.evaluate(() => {
    const bar = document.querySelector(".find-bar")
    const search = document.querySelector(".search-box")?.getBoundingClientRect()
    const modes = document.querySelector(".list-modes")?.getBoundingClientRect()
    const buttons = [...document.querySelectorAll(".list-modes .list-mode")].map((button) => ({ text: button.textContent?.trim() ?? "", mode: button.dataset.mode ?? "", pressed: button.getAttribute("aria-pressed"), height: button.getBoundingClientRect().height }))
    return { placeholder: document.querySelector(".list-search")?.getAttribute("placeholder") ?? null, buttons, below: !!search && !!modes && modes.top >= search.bottom - 1, inside: !!bar && !!modes && modes.right <= bar.getBoundingClientRect().right + 1, view: window.innerWidth }
  })

// The records of the text store of this device. WHY the check of the name first: a plain open of a database
// that does not exist would make an empty one, and the app would then find no object stores.
const stored = (page) =>
  page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        indexedDB.databases().then((databases) => {
          const names = databases.map((entry) => entry.name)
          if (!names.includes("x-pdf-content-text")) return resolve({ names, stores: [], texts: [], plans: [] })
          const open = indexedDB.open("x-pdf-content-text")
          open.onerror = () => reject(open.error)
          open.onsuccess = () => {
            const db = open.result
            const stores = [...db.objectStoreNames]
            if (!stores.includes("texts") || !stores.includes("plans")) {
              db.close()
              return resolve({ names, stores, texts: [], plans: [] })
            }
            const tx = db.transaction(["texts", "plans"], "readonly")
            const texts = tx.objectStore("texts").getAll()
            const plans = tx.objectStore("plans").getAll()
            tx.oncomplete = () => {
              db.close()
              resolve({ names, stores, texts: texts.result, plans: plans.result })
            }
            tx.onerror = () => reject(tx.error)
          }
        }, reject)
      }),
  )

const recordOf = (data, entry) => data.texts.find((record) => record.sha === entry.sha)
const haveAny = (data, entries) => entries.some((entry) => recordOf(data, entry) !== undefined)
const haveAll = (data, entries) => entries.every((entry) => recordOf(data, entry) !== undefined)

export async function checkListSearch(name, browser, ctx) {
  const { expect, base, shotFile, kit } = ctx
  const { answerAsk, rowMenu, thumbMenu, pageIds, positionLabel } = kit
  const problems = []
  const contexts = []
  try {
    for (const size of WINDOWS) {
      const sizeText = `${size.width}x${size.height}`
      let shotNumber = 0
      const shot = async (page, label) => {
        shotNumber += 1
        const target = shotFile(`list-search-${String(shotNumber).padStart(2, "0")}-${label}-${sizeText}`)
        await page.screenshot({ path: target })
        console.log(`      screenshot ${target}`)
      }
      const newPage = async (label) => {
        const context = await browser.newContext({ ignoreHTTPSErrors: true, hasTouch: true, viewport: size })
        await context.addInitScript(FLOATING)
        await context.addInitScript(WATCH)
        await context.addInitScript(PUTS)
        contexts.push(context)
        const page = await openApp(context, base, `${label}${sizeText}`, problems)
        return { context, page }
      }
      const { context: contextA, page: a } = await newPage("A")

      const waitHits = async (page, want, what) => {
        let last = null
        await until(
          async () => {
            last = (await hitsOf(page)).map((hit) => hit.name)
            return same(last, want)
          },
          `${what} (want ${want.join(",")})`,
          30_000,
        ).catch((error) => {
          throw new Error(`${error.message}, got ${JSON.stringify(last)}`)
        })
        return hitsOf(page)
      }
      const search = async (page, text) => {
        await page.fill(".list-search", text)
      }
      const mode = async (page, which) => {
        await page.click(`.list-mode[data-mode="${which}"]`)
        await until(async () => (await page.getAttribute(`.list-mode[data-mode="${which}"]`, "aria-pressed")) === "true", `the ${which} switch is pressed`, 5_000)
      }
      const readingNow = (page) => page.evaluate(() => window.__reading ?? [])
      const waitStored = (page, entries, what) => until(async () => haveAll(await stored(page), entries), what, 90_000, 300)

      // LSR-0: the switch sits under the search box. Names is the default of a new device.
      const first = await modeState(a)
      expect(
        first.buttons.length === 2 &&
          first.buttons[0].mode === "names" &&
          first.buttons[0].text === "Names" &&
          first.buttons[0].pressed === "true" &&
          first.buttons[1].mode === "content" &&
          first.buttons[1].text === "Content" &&
          first.buttons[1].pressed === "false" &&
          first.buttons.every((button) => button.height >= 43.5) &&
          first.below &&
          first.inside &&
          first.placeholder === "Search PDF names",
        `${name}: LSR-0 the switch Names and Content sits under the search box, Names is pressed, and the buttons are 44 px high (${sizeText})`,
        JSON.stringify(first),
      )
      await shot(a, "switch-names")

      // LSR-1: the Content switch reads the PDFs in the background. The reading line shows and goes.
      await mode(a, "content")
      expect((await modeState(a)).placeholder === "Search PDF content", `${name}: LSR-1 the Content switch changes the words of the search box (${sizeText})`, JSON.stringify(await modeState(a)))
      // WHY a group for Market: the result row shows the group path.
      await a.setInputFiles("input.file-input", PDFS.map(pdfOf))
      for (const entry of PDFS) await a.waitForSelector(file(entry.title), { timeout: 30_000 })
      await a.click('[data-action="new-group"]')
      await answerAsk(a, "Shelf")
      await a.waitForSelector(group("Shelf"))
      if (!(await a.locator(`${group("Shelf")}.selected`).count())) await a.click(`${group("Shelf")} .row-main`)
      await a.waitForSelector(`${group("Shelf")}.selected`)
      await a.setInputFiles("input.file-input", pdfOf(MARKET))
      await a.waitForSelector(file("Market"), { timeout: 30_000 })
      await waitStored(a, ALL, "the text of every test PDF is stored on this device")
      await until(async () => (await a.locator(".content-status:not([hidden])").count()) === 0, "the reading line goes away", 30_000)
      const lineTexts = await readingNow(a)
      expect(
        lineTexts.length > 0 && lineTexts.every((text) => /^Reading the text of \d+ of \d+ PDFs?$/.test(text)),
        `${name}: LSR-1 the line "Reading the text of N of M PDFs" shows while the PDFs are read, and it goes away at the end (${sizeText})`,
        JSON.stringify(lineTexts),
      )

      // LSR-2: one row for each PDF with a match, most matches first, up to 3 lines with the word in bold.
      await search(a, "zanzibar")
      const hits = await waitHits(a, ["Five 5", "Market", "Atlas 40", "Notes A"], "four PDFs match, most matches first")
      const by = (title) => hits.find((hit) => hit.name === title)
      const atlas = by("Atlas 40")
      const five = by("Five 5")
      const market = by("Market")
      const allLines = hits.flatMap((hit) => hit.lines)
      expect(
        hits.map((hit) => hit.matches).join("|") === "5 matches|3 matches|2 matches|1 match" &&
          by("Atlas 40").path === "Top level" &&
          market.path === "Shelf" &&
          five.lines.length === 3 &&
          same(five.lines.map((line) => line.page), ["p. 1", "p. 2", "p. 3"]) &&
          market.lines.length >= 1 &&
          market.lines.length <= 3 &&
          atlas.lines.length === 2 &&
          same(atlas.lines.map((line) => line.page), ["p. 27", "p. 33"]) &&
          same(atlas.lines.map((line) => line.word), ["zanzibar", "Zanzibar"]) &&
          by("Notes A").lines.length === 1,
        `${name}: LSR-2 each PDF with a match has one row with its group path and its match count, up to 3 lines, most matches first (${sizeText})`,
        JSON.stringify(hits.map((hit) => ({ name: hit.name, path: hit.path, matches: hit.matches, pages: hit.lines.map((line) => line.page) }))),
      )
      expect(
        allLines.every((line) => line.weight >= 600 && line.height >= 43.5 && line.left >= 0 && line.right <= size.width && line.text.toLowerCase().includes("zanzibar")),
        `${name}: LSR-2 the word is bold in each line, each line is 44 px high and stays inside the window (${sizeText})`,
        JSON.stringify(allLines.map((line) => ({ weight: line.weight, height: line.height, right: line.right }))),
      )
      await shot(a, "content-results")

      // LSR-3: case and accents do not count. A scanned PDF has no match. Names still finds its name.
      // WHY a wait for the bold word: all three words find the same PDF, so the name alone cannot tell the old results from the new.
      const findWord = async (text, word) => {
        await search(a, text)
        await until(async () => (await hitsOf(a)).map((hit) => `${hit.name}:${hit.lines[0]?.word}`).join("|") === `Menu card:${word}`, `${text} finds the menu with the bold word ${word}`, 20_000)
        return hitsOf(a)
      }
      const accent = await findWord("facade", "Façade")
      const upper = await findWord("SOUFFLÉ", "Soufflé")
      const burnt = await findWord("crepe", "Crêpe")
      expect(
        accent[0].lines[0].word === "Façade" && upper[0].lines[0].word === "Soufflé" && burnt[0].lines[0].word === "Crêpe",
        `${name}: LSR-3 case and accents do not count, and the bold word keeps its own letters (${sizeText})`,
        JSON.stringify([accent[0].lines, upper[0].lines, burnt[0].lines]),
      )
      await shot(a, "content-accents")
      await search(a, "scan only")
      await until(async () => ((await a.textContent(".rows .empty")) ?? "").trim() === "Nothing matches.", "a scanned PDF gives no content match", 10_000)
      await mode(a, "names")
      await a.waitForSelector('.row.found[data-name="Scan only"]', { timeout: 10_000 })
      await search(a, "zanzibar")
      await until(async () => ((await a.textContent(".rows .empty")) ?? "").trim() === "Nothing matches.", "Names does not read the text", 10_000)
      expect(true, `${name}: LSR-3 a scanned PDF gives no content match, Names finds its name, and Names does not read the text (${sizeText})`)
      await mode(a, "content")

      // LSR-4: the color dots filter the results.
      await search(a, "")
      await a.waitForSelector(file("Notes A"))
      await rowMenu(a, file("Notes A"), "Color tags")
      await a.waitForSelector('.menu [data-item="tag-red"]')
      await a.click('.menu [data-item="tag-red"]')
      await a.click(".list-title")
      await search(a, "zanzibar")
      await waitHits(a, ["Five 5", "Market", "Atlas 40", "Notes A"], "four PDFs match again")
      await a.click('.tag-filter-dot[data-tag="red"]')
      const red = await waitHits(a, ["Notes A"], "the red dot keeps the red PDF")
      await shot(a, "content-red-dot")
      await a.click('.tag-filter-dot[data-tag="blue"]')
      await until(async () => ((await a.textContent(".rows .empty")) ?? "").trim() === "Nothing matches.", "the blue dot shows no PDF", 10_000)
      await a.click('.tag-filter-dot[data-tag="blue"]')
      await waitHits(a, ["Five 5", "Market", "Atlas 40", "Notes A"], "no dot shows all four PDFs")
      expect(red.length === 1 && red[0].matches === "1 match", `${name}: LSR-4 a color dot keeps only the PDFs with that color in the results (${sizeText})`, JSON.stringify(red))

      // LSR-5: a tap on a line opens the PDF at that page. The tool panel search shows the word, and the page has marks.
      const opened = async (view, count) => {
        await a.waitForSelector(".search-field", { state: "visible", timeout: 20_000 })
        await until(async () => (await a.inputValue(".search-field")) === "zanzibar", "the tool panel search holds the word", 10_000)
        await until(async () => ((await a.textContent(".search-count")) ?? "").trim() === count, `the count is ${count}`, 20_000)
        await until(async () => (await a.getAttribute(".page-number", "data-number")) === String(view), `the view shows page ${view}`, 20_000)
        await until(async () => (await a.locator(`.page[data-page="${view}"] .mark`).count()) >= 1, `page ${view} shows a mark`, 20_000)
        return a.evaluate(() => ({ current: document.querySelectorAll(".mark.current").length, onPage: document.querySelector(".mark.current")?.closest(".page")?.dataset.page ?? null, label: document.querySelector(".page-number")?.textContent?.trim() ?? "" }))
      }
      const lineOf = (title, label) => a.locator(".content-hit", { has: a.locator(`.row-name:text-is("${title}")`) }).locator(".content-line", { has: a.locator(`.content-page:text-is("${label}")`) })
      await lineOf("Atlas 40", "p. 33").tap()
      const p33 = await opened(33, "2 of 2")
      await shot(a, "opened-page-33")
      await a.click('[data-action="back"]')
      await a.waitForSelector(".list-bar", { state: "visible" })
      await waitHits(a, ["Five 5", "Market", "Atlas 40", "Notes A"], "the results are back after the PDF closes")
      await lineOf("Atlas 40", "p. 27").click()
      const p27 = await opened(27, "1 of 2")
      expect(
        p33.current === 1 && p33.onPage === "33" && p27.current === 1 && p27.onPage === "27",
        `${name}: LSR-5 a tap on a line opens the PDF at that page, the tool panel search holds the word, and the match on that page is marked (${sizeText})`,
        JSON.stringify({ p33, p27, label: await positionLabel(a) }),
      )
      await a.click('[data-action="back"]')
      await a.waitForSelector(".list-bar", { state: "visible" })

      // LSR-6: each device keeps its own switch. A reload keeps it, and a reload reads nothing again.
      const beforeRead = await stored(a)
      await a.reload()
      await a.waitForSelector("body[data-ready='1']")
      const afterReload = await modeState(a)
      await search(a, "zanzibar")
      await waitHits(a, ["Five 5", "Market", "Atlas 40", "Notes A"], "the results come back after a reload")
      await a.waitForTimeout(1_800)
      const writes = await a.evaluate(() => window.__puts ?? [])
      const rewritten = ALL.filter((entry) => writes.includes(entry.sha)).map((entry) => entry.title)
      expect(
        afterReload.buttons[1].pressed === "true" && afterReload.placeholder === "Search PDF content" && rewritten.length === 0,
        `${name}: LSR-6 a reload keeps the Content switch, shows the results from the stored text, and reads no stored PDF again (${sizeText})`,
        JSON.stringify({ afterReload, rewritten, writes: writes.length, stored: beforeRead.texts.length }),
      )
      const { page: b } = await newPage("B")
      const second = await modeState(b)
      expect(second.buttons[0].pressed === "true" && second.buttons[1].pressed === "false", `${name}: LSR-6 a second device starts on Names, because each device keeps its own switch (${sizeText})`, JSON.stringify(second))
      await b.tap('.list-mode[data-mode="content"]')
      await b.waitForSelector('.list-mode[data-mode="content"][aria-pressed="true"]')
      await waitStored(b, ALL, "the second device reads its own copy of the text")
      await search(b, "zanzibar")
      const secondHits = await waitHits(b, ["Five 5", "Market", "Atlas 40", "Notes A"], "the second device finds the same four PDFs")
      expect(
        same(secondHits.map((hit) => hit.matches), ["5 matches", "3 matches", "2 matches", "1 match"]) && (await modeState(a)).buttons[1].pressed === "true",
        `${name}: LSR-6 the second device reads its own copy of the text and finds the same PDFs, and the first device keeps Content (${sizeText})`,
        JSON.stringify(secondHits.map((hit) => [hit.name, hit.matches])),
      )
      await shot(b, "second-device")

      // LSR-7: the stored text. Its own database, one record for each PDF, and the size.
      const data = await stored(a)
      const atlasRecord = recordOf(data, PDFS[0])
      const scanRecord = recordOf(data, PDFS[5])
      const chars = data.texts.reduce((sum, record) => sum + record.pages.reduce((total, text) => total + text.length, 0), 0)
      const encoder = await a.evaluate(
        ({ texts, plans }) => {
          const encode = new TextEncoder()
          return { texts: encode.encode(JSON.stringify(texts)).length, plans: encode.encode(JSON.stringify(plans)).length }
        },
        { texts: data.texts, plans: data.plans },
      )
      const pagesInPlans = data.plans.reduce((sum, plan) => sum + plan.pages.length, 0)
      console.log(
        `      stored text (${sizeText}): ${data.texts.length} PDFs, ${chars} characters, ${encoder.texts} bytes of text records, ${encoder.plans} bytes of page plans for ${pagesInPlans} pages (${(encoder.plans / pagesInPlans).toFixed(0)} bytes of plan for each page, ${(encoder.texts / data.texts.length).toFixed(0)} bytes of text record for each PDF)`,
      )
      expect(
        data.names.includes("x-pdf-content-text") &&
          same([...data.stores].sort(), ["plans", "texts"]) &&
          atlasRecord?.pages.length === 40 &&
          atlasRecord.pages[26].includes("zanzibar lantern") &&
          scanRecord?.pages.length === 2 &&
          data.plans.length >= ALL.length,
        `${name}: LSR-7 the text sits in its own database, one record for each PDF: 40 pages for the long PDF and two empty pages for the scanned PDF (${sizeText})`,
        JSON.stringify({ names: data.names, stores: data.stores, texts: data.texts.length, plans: data.plans.length, atlas: atlasRecord?.pages.length, scan: scanRecord?.pages }),
      )

      // LSR-8: the search works with no network.
      await contextA.setOffline(true)
      try {
        await search(a, "lantern")
        const offline = await waitHits(a, ["Atlas 40"], "the search finds the lantern with no network")
        await search(a, "zanzibar")
        await waitHits(a, ["Five 5", "Market", "Atlas 40", "Notes A"], "the search finds the word with no network")
        await shot(a, "offline")
        expect(offline[0].lines[0].page === "p. 27", `${name}: LSR-8 the search finds the text with no network (${sizeText})`, JSON.stringify(offline))
      } finally {
        await contextA.setOffline(false)
      }

      // LSR-9: a deleted page is not searched.
      await lineOf("Atlas 40", "p. 33").click()
      await opened(33, "2 of 2")
      const ids = await pageIds(a)
      await thumbMenu(a, ids[32], "delete")
      await answerAsk(a)
      await a.click('[data-action="back"]')
      await a.waitForSelector(".list-bar", { state: "visible" })
      await search(a, "")
      await search(a, "zanzibar")
      const skipped = await until(
        async () => {
          const now = await hitsOf(a)
          const atlasNow = now.find((hit) => hit.name === "Atlas 40")
          return atlasNow !== undefined && atlasNow.matches === "1 match" && same(atlasNow.lines.map((line) => line.page), ["p. 27"])
        },
        "the deleted page is not in the results",
        20_000,
      ).then(() => true)
      expect(skipped, `${name}: LSR-9 a deleted page is not searched, and the other pages keep their numbers (${sizeText})`)

      // LSR-10: the text of a PDF in the Trash stays, but the Trash is not searched. Empty Trash removes the text.
      await search(a, "qwerty")
      await waitHits(a, ["Plain"], "the PDF is found before it goes to the Trash")
      await search(a, "")
      await rowMenu(a, file("Plain"), "Delete")
      await a.waitForSelector(file("Plain"), { state: "detached" })
      await search(a, "qwerty")
      await until(async () => ((await a.textContent(".rows .empty")) ?? "").trim() === "Nothing matches.", "a PDF in the Trash is not searched", 10_000)
      await a.waitForTimeout(1_000)
      const inTrash = recordOf(await stored(a), PDFS[4]) !== undefined
      await search(a, "")
      await a.click('[data-action="trash"]')
      await a.waitForSelector('[data-action="empty-trash"]')
      await a.click('[data-action="empty-trash"]')
      await answerAsk(a)
      await until(async () => recordOf(await stored(a), PDFS[4]) === undefined, "the text of the emptied PDF leaves the store", 20_000)
      expect(inTrash, `${name}: LSR-10 the text of a PDF in the Trash stays until Empty Trash, the Trash is not searched, and Empty Trash removes the text (${sizeText})`)

      // ---- Clean up, so that the next window starts with an empty list ----
      await a.click('[data-action="trash"]').catch(() => undefined)
      for (const title of ["Atlas 40", "Five 5", "Notes A", "Menu card", "Scan only", "Market"]) {
        if (!(await a.locator(file(title)).count())) await a.click(`${group("Shelf")} .row-main`).catch(() => undefined)
        await rowMenu(a, file(title), "Delete")
        await a.waitForSelector(file(title), { state: "detached", timeout: 15_000 })
      }
      await rowMenu(a, group("Shelf"), "Delete")
      await answerAsk(a)
      await a.waitForSelector(group("Shelf"), { state: "detached", timeout: 15_000 })
      if (!(await a.locator('[data-action="empty-trash"]').count())) await a.click('[data-action="trash"]')
      await a.waitForSelector('[data-action="empty-trash"]')
      await a.click('[data-action="empty-trash"]')
      await answerAsk(a)
      await until(async () => (await a.locator(".row.trashed").count()) === 0, "the Trash is empty", 20_000)
      const rows = ALL.map((entry) => file(entry.title)).join(", ")
      await until(async () => (await b.locator(rows).count()) === 0, "the second device has no test row", 20_000)
      await until(async () => !haveAny(await stored(a), ALL), "the stored text of the test PDFs is gone", 20_000)
    }
    expect(problems.length === 0, `${name}: LSR-11 no page error, console error or console warning in the list search steps`, problems.join(" | "))
  } finally {
    for (const context of contexts) await context.close().catch(() => undefined)
  }
}
