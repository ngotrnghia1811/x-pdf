import { openToolPdf } from "./check-editor-textbox.mjs"
import { pageStep, placeOf, touchPan, wheelZoom } from "./check-editor-zoom-kit.mjs"

// The zoom steps of unit 4.10 (line 7, Q-A 2:8.7): "Zooming sometime launch several pages ahead?"
// `check-editor-polish6.mjs` calls them with its context with no hub (`makeContext`).
// - P6-26 and P6-27: a second tap on Fit width keeps the page that the user looks at, and logs it.
// - P6-28: a small pan of two fingers never glides.
// - P6-29: a fling of one finger still glides, and logs it with its finger count.
// A 40-page PDF, at the size of the iPad mini 5 (1024 x 736).

async function waitFor(check, timeout = 15_000) {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    if (await check()) return true
    await new Promise((resolve) => setTimeout(resolve, 150))
  }
  return false
}

export async function checkZoomJump(name, parent, kit, makeContext) {
  const { expect } = kit
  const { context, logs } = await makeContext(parent, { width: 1024, height: 736 })
  const page = await context.newPage()
  const errors = []
  page.on("pageerror", (error) => errors.push(error.message))
  const fit = '.view-bar [data-action="fit"]'
  const at = (place) => `page ${place.page} spot ${place.spot.toFixed(2)} zoom ${place.zoom}`
  try {
    await page.goto(parent.url().split("#")[0])
    await page.waitForSelector("body[data-ready='1']")
    await page.waitForSelector(".list-bar", { state: "visible" })
    await openToolPdf(name, page, kit, `polish6-zoom-${name}`, ["Zoom jump"], 40)
    await page.waitForSelector('.page[data-page="40"]', { state: "attached" })

    // P6-26. Zoom in, read page 5, Fit, scroll 10 pages, Fit again: the page of now stays.
    await wheelZoom(page, -90)
    const zoomed = await placeOf(page)
    await page.evaluate(async () => {
      const scroller = document.querySelector(".scroller")
      const target = document.querySelector('.page[data-page="5"]').getBoundingClientRect()
      scroller.scrollTop += target.top - scroller.getBoundingClientRect().top + target.height * 0.33
    })
    await page.waitForTimeout(400)
    const reading = await placeOf(page)
    await page.click(fit)
    await page.waitForTimeout(500)
    const fitted = await placeOf(page)
    const returnFlag = await page.getAttribute(fit, "data-return")
    const step = await pageStep(page)
    await page.evaluate((distance) => (document.querySelector(".scroller").scrollTop += distance), 10 * step)
    await page.waitForTimeout(500)
    const scrolled = await placeOf(page)
    await page.click(fit)
    await page.waitForTimeout(700)
    const back = await placeOf(page)
    const zoomBack = Math.abs(back.zoom - reading.zoom) < 0.01
    expect(
      zoomed.zoom > 1.5 && reading.page === 5 && fitted.page === 5 && Math.abs(fitted.spot - reading.spot) < 0.04 && returnFlag === "true" && scrolled.page === 15 && zoomBack && back.page === scrolled.page && Math.abs(back.spot - scrolled.spot) < 0.04,
      `${name}: P6-26 Fit, a scroll of 10 pages and Fit again: the old zoom and the page of now (15), not the old page (5)`,
      JSON.stringify({ reading: at(reading), fitted: at(fitted), scrolled: at(scrolled), back: at(back), returnFlag }),
    )

    // P6-27. Each tap logs one line: the zoom, the page and the spot before and after, and no content.
    const logged = await waitFor(() => logs.filter((line) => line.kind === "fit").length >= 2)
    const lines = logs.filter((line) => line.kind === "fit").map((line) => String(line.text).split(" | ")[0])
    const fitLine = lines.find((text) => text.startsWith("fit "))
    const returnLine = lines.find((text) => text.startsWith("return "))
    const pattern = /zoom (\d+\.\d\d) -> (\d+\.\d\d), page (\d+) spot (\d\.\d\d) -> page (\d+) spot (\d\.\d\d)$/
    const fitParts = fitLine ? pattern.exec(fitLine) : null
    const returnParts = returnLine ? pattern.exec(returnLine) : null
    expect(
      logged && fitParts !== null && returnParts !== null && Number(fitParts[2]) === 1 && Number(fitParts[3]) === 5 && Number(fitParts[5]) === 5 && Number(returnParts[1]) === 1 && Number(returnParts[3]) === 15 && Number(returnParts[5]) === 15 && !/Zoom jump/.test(lines.join(" ")),
      `${name}: P6-27 a tap on Fit width logs one line, with the zoom, the page and the spot before and after`,
      JSON.stringify(lines),
    )

    // P6-28. A small pan of two fingers, under the start of the zoom, never glides.
    await page.waitForTimeout(400)
    const glidesBefore = logs.filter((line) => line.kind === "glide").length
    const two = await touchPan(page, { fingers: 2, dy: -14, steps: 8, liftGap: 6 })
    await page.waitForTimeout(300)
    const glidesTwo = logs.filter((line) => line.kind === "glide").length - glidesBefore
    expect(
      Math.abs(two.after - two.lift) <= 1 && two.lift - two.start.top > 40 && two.zoom === two.start.zoom && glidesTwo === 0,
      `${name}: P6-28 a small pan of two fingers scrolls and then stops: no glide, no zoom`,
      JSON.stringify({ two, glides: glidesTwo }),
    )
    // A lift of both fingers at once and a pan of three fingers behave the same.
    const quick = await touchPan(page, { fingers: 2, dy: -20, steps: 6, liftGap: 0 })
    expect(Math.abs(quick.after - quick.lift) <= 1, `${name}: P6-28 two fingers that lift at the same time do not glide`, JSON.stringify(quick))

    // P6-29. One finger still glides, and the log says so with the finger count.
    const one = await touchPan(page, { fingers: 1, dy: -30, steps: 6, wait: 1000 })
    const sawGlide = await waitFor(() => logs.some((line) => line.kind === "glide" && /^start, fingers 1, speed \d/.test(String(line.text))), 8000)
    expect(one.after - one.lift > 60 && sawGlide, `${name}: P6-29 a fling of one finger still glides, and the log has one line with fingers 1`, JSON.stringify({ one, glideLines: logs.filter((line) => line.kind === "glide").map((line) => String(line.text).split(" | ")[0]) }))
    const odd = errors.filter((text) => !/abort/i.test(text))
    expect(odd.length === 0, `${name}: P6-29 no page error in the zoom steps`, odd.join(" | "))
  } finally {
    await context.close()
  }
}
