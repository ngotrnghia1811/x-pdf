import { describe, expect, it } from "vitest"
import { FitReturn, fitLogText } from "../src/viewer/fit-return"
import { anchorAt, topFor, type PageAnchor } from "../src/viewer/page-anchor"
import { PAGE_MARGIN, fitWidthScale, layoutPages } from "../src/viewer/layout"

it("returns to the old zoom and the old sideways scroll, and keeps no scroll top", () => {
  const memory = new FitReturn()
  const old = { zoom: 2.4, left: 200 }
  expect(memory.tap(old)).toBeNull()
  expect(memory.available).toBe(true)
  expect(memory.tap({ zoom: 1, left: 0 })).toEqual(old)
  expect(memory.available).toBe(false)
})
it("drops a return after a zoom change and starts empty for another PDF", () => {
  const memory = new FitReturn()
  memory.tap({ zoom: 2, left: 60 })
  memory.clear()
  expect(memory.available).toBe(false)
  expect(new FitReturn().available).toBe(false)
})

// The rule of Q-A 2:8.7 line 3: after Fit, a scroll of 10 pages and a second Fit, the page of now
// stays in view at the old zoom. The test lays out a 40-page column at both zooms.
describe("the Fit return keeps the page of now", () => {
  const VIEW = 820
  const sizes = Array.from({ length: 40 }, () => ({ width: 595, height: 842 }))
  const layoutAt = (zoom: number) => layoutPages(sizes, fitWidthScale(sizes, VIEW) * zoom, VIEW)
  const pageTop = (scale: number) => (y: number) => Math.max(0, y - PAGE_MARGIN * scale)
  const goTo = (zoom: number, anchor: PageAnchor): number => {
    const layout = layoutAt(zoom)
    return topFor(layout.pages, anchor, pageTop(layout.scale)) as number
  }

  it("goes back to the old zoom at the page that the user scrolled to, not at the old page", () => {
    const zoomed = 2.4
    const tall = layoutAt(zoomed)
    // The user reads page 5 at the zoom 2.4, a third into the page.
    const oldTop = (tall.pages[4]?.y ?? 0) + 0.33 * (tall.pages[4]?.height ?? 0)
    const first = anchorAt(tall.pages, oldTop) as PageAnchor
    expect(first.index).toBe(4)
    // Fit: the same page at zoom 1.
    const fitTop = goTo(1, first)
    const fit = layoutAt(1)
    expect(anchorAt(fit.pages, fitTop)?.index).toBe(4)
    // The user scrolls 10 pages at the fit zoom.
    const scrolled = fitTop + 10 * ((fit.pages[1]?.y ?? 0) - (fit.pages[0]?.y ?? 0))
    const now = anchorAt(fit.pages, scrolled) as PageAnchor
    expect(now.index).toBe(14)
    // The second Fit: the old zoom, the page of now.
    const backTop = goTo(zoomed, now)
    expect(anchorAt(tall.pages, backTop)?.index).toBe(14)
    // The old rule restored the stored top and showed page 5 again.
    expect(anchorAt(tall.pages, oldTop)?.index).toBe(4)
    expect(anchorAt(tall.pages, backTop)?.index).not.toBe(anchorAt(tall.pages, oldTop)?.index)
  })

  it("keeps the spot in the page, within a pixel of the layout", () => {
    const tall = layoutAt(2.4)
    const spot = anchorAt(tall.pages, (tall.pages[20]?.y ?? 0) + 0.5 * (tall.pages[20]?.height ?? 0)) as PageAnchor
    const fit = layoutAt(1)
    const fitTop = goTo(1, spot)
    const back = anchorAt(fit.pages, fitTop) as PageAnchor
    expect(back.index).toBe(20)
    expect(back.offset).toBeCloseTo(0.5, 3)
    const again = anchorAt(tall.pages, goTo(2.4, back)) as PageAnchor
    expect(again.index).toBe(20)
    expect(again.offset).toBeCloseTo(0.5, 3)
  })

  it("shows the margin above a page when the view is at its top", () => {
    const layout = layoutAt(1)
    expect(topFor(layout.pages, { index: 3, offset: 0 }, pageTop(layout.scale))).toBeCloseTo((layout.pages[3]?.y ?? 0) - PAGE_MARGIN * layout.scale, 6)
  })
})

describe("anchorAt and topFor", () => {
  const pages = [
    { y: 10, height: 100 },
    { y: 122, height: 100 },
  ]
  it("finds the page at the top and the spot", () => {
    expect(anchorAt(pages, 0)).toEqual({ index: 0, offset: 0 })
    expect(anchorAt(pages, 60)).toEqual({ index: 0, offset: 0.5 })
    expect(anchorAt(pages, 122)).toEqual({ index: 1, offset: 0 })
    expect(anchorAt(pages, 5000)).toEqual({ index: 0, offset: 1 })
  })
  it("gives nothing for no page", () => {
    expect(anchorAt([], 10)).toBeNull()
    expect(topFor([], { index: 0, offset: 0 }, (y) => y)).toBeNull()
  })
  it("clamps an index that is past the last page", () => {
    expect(topFor(pages, { index: 9, offset: 0.5 }, (y) => y)).toBe(172)
  })
})

describe("fitLogText (client log)", () => {
  it("names the zoom, the page and the spot before and after, and nothing else", () => {
    expect(fitLogText(true, 1, 2.4, { page: 15, spot: 0.3333 }, { page: 15, spot: 0.33 })).toBe("return zoom 1.00 -> 2.40, page 15 spot 0.33 -> page 15 spot 0.33")
    expect(fitLogText(false, 2.4, 1, { page: 5, spot: 0 }, { page: 5, spot: 0 })).toBe("fit zoom 2.40 -> 1.00, page 5 spot 0.00 -> page 5 spot 0.00")
  })
})
