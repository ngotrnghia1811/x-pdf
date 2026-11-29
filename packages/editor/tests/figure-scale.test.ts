import { describe, expect, it } from "vitest"
import { FIGURE_SCALE_UNIT, figureScale } from "../src/figures/figure-scale"

describe("figureScale", () => {
  it("is the page width over 1000", () => {
    expect(FIGURE_SCALE_UNIT).toBe(1000)
    expect(figureScale(2560)).toBeCloseTo(2.56, 10)
    expect(figureScale(1000)).toBe(1)
    expect(figureScale(320)).toBeCloseTo(0.32, 10)
  })

  it("gives the pen the same look on a small and a big figure", () => {
    // The screen size of a stroke is the width times the zoom. A figure at fit width shows
    // its width as the same screen width, so the zoom is (screen width / page width).
    const screen = 1000
    const look = (pageWidth: number) => 2 * figureScale(pageWidth) * (screen / pageWidth)
    expect(look(2560)).toBeCloseTo(look(320), 10)
  })

  it("gives 1 for a missing or bad width, so a PDF is never changed by it", () => {
    expect(figureScale(null)).toBe(1)
    expect(figureScale(undefined)).toBe(1)
    expect(figureScale(0)).toBe(1)
    expect(figureScale(-5)).toBe(1)
    expect(figureScale(Number.NaN)).toBe(1)
    expect(figureScale(Number.POSITIVE_INFINITY)).toBe(1)
  })
})
