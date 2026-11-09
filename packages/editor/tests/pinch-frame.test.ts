import { describe, expect, it } from "vitest"
import { clampZoom, fitWidthScale, layoutPages, PAGE_MARGIN, type PageSize } from "../src/viewer/layout"
import { pinchFrame, type PinchStart, type PinchView } from "../src/viewer/pinch-frame"

// A small seeded random number source: the same numbers on every run.
function random(seed: number): () => number {
  let state = seed
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296
    return state / 4294967296
  }
}

function startOf(sizes: PageSize[], zoom: number, view: PinchView, holdX: number, holdY: number): PinchStart {
  const fit = fitWidthScale(sizes, view.width)
  const layout = layoutPages(sizes, fit * zoom, view.width)
  return {
    zoom,
    fit,
    widest: Math.max(1, ...sizes.map((p) => p.width)),
    contentWidth: layout.contentWidth,
    contentHeight: layout.contentHeight,
    anchorX: view.scrollLeft + holdX,
    anchorY: view.scrollTop + holdY,
  }
}

// Where a page corner shows in the view while the transform is on, and where
// it shows after the one layout at the new zoom.
function previewAndFinal(sizes: PageSize[], zoom: number, next: number, view: PinchView, holdX: number, holdY: number, moveX = holdX, moveY = holdY) {
  const start = startOf(sizes, zoom, view, holdX, holdY)
  const frame = pinchFrame(start, next, moveX, moveY, view)
  const before = layoutPages(sizes, start.fit * zoom, view.width)
  const after = layoutPages(sizes, start.fit * next, view.width)
  return sizes.map((_, i) => {
    const b = before.pages[i]!
    const a = after.pages[i]!
    return {
      preview: { x: -view.scrollLeft + frame.tx + frame.factor * b.x, y: -view.scrollTop + frame.ty + frame.factor * b.y },
      final: { x: a.x - frame.scrollLeft, y: a.y - frame.scrollTop },
    }
  })
}

describe("pinchFrame", () => {
  it("matches the layout after the pinch, for 300 seeded cases", () => {
    const next = random(7)
    for (let n = 0; n < 300; n++) {
      const count = 1 + Math.floor(next() * 6)
      const sizes: PageSize[] = []
      for (let i = 0; i < count; i++) sizes.push({ width: 300 + Math.floor(next() * 500), height: 400 + Math.floor(next() * 600) })
      const view: PinchView = { width: 600 + Math.floor(next() * 600), height: 600 + Math.floor(next() * 700), scrollLeft: 0, scrollTop: 0 }
      const zoom = clampZoom(0.5 + next() * 3.5)
      const target = clampZoom(0.5 + next() * 3.5)
      const layout = layoutPages(sizes, fitWidthScale(sizes, view.width) * zoom, view.width)
      view.scrollLeft = Math.floor(next() * Math.max(0, layout.contentWidth - view.width))
      view.scrollTop = Math.floor(next() * Math.max(0, layout.contentHeight - view.height))
      const holdX = next() * view.width
      const holdY = next() * view.height
      const moveX = next() * view.width
      const moveY = next() * view.height
      for (const { preview, final } of previewAndFinal(sizes, zoom, target, view, holdX, holdY, moveX, moveY)) {
        expect(Math.abs(preview.x - final.x)).toBeLessThan(1e-6)
        expect(Math.abs(preview.y - final.y)).toBeLessThan(1e-6)
      }
    }
  })

  it("puts the point under the fingers back at the fingers after the layout", () => {
    const sizes: PageSize[] = [{ width: 612, height: 792 }, { width: 612, height: 792 }]
    const view: PinchView = { width: 820, height: 1180, scrollLeft: 0, scrollTop: 300 }
    const start = startOf(sizes, 1, view, 410, 500)
    const frame = pinchFrame(start, 2.5, 410, 500, view)
    const after = layoutPages(sizes, start.fit * 2.5, view.width)
    // The anchor in page units, found from the layout before the pinch.
    const before = layoutPages(sizes, start.fit, view.width)
    const unitsDown = (start.anchorY - before.pages[0]!.y) / before.scale
    const unitsAcross = (start.anchorX - before.pages[0]!.x) / before.scale
    expect(after.pages[0]!.y + unitsDown * after.scale - frame.scrollTop).toBeCloseTo(500, 4)
    expect(after.pages[0]!.x + unitsAcross * after.scale - frame.scrollLeft).toBeCloseTo(410, 4)
  })

  it("moves with the fingers (a pan) while it zooms", () => {
    const sizes: PageSize[] = [{ width: 612, height: 792 }, { width: 612, height: 792 }]
    const view: PinchView = { width: 820, height: 1180, scrollLeft: 0, scrollTop: 300 }
    const start = startOf(sizes, 1, view, 410, 500)
    const still = pinchFrame(start, 2, 410, 500, view)
    const moved = pinchFrame(start, 2, 410, 440, view)
    // The fingers moved up by 60 px, so the picture moves up by 60 px.
    expect(still.scrollTop - moved.scrollTop).toBeCloseTo(-60, 6)
    expect(moved.ty - still.ty).toBeCloseTo(-60, 6)
  })

  it("does not scroll outside the content", () => {
    const sizes: PageSize[] = [{ width: 612, height: 792 }]
    const view: PinchView = { width: 820, height: 1180, scrollLeft: 0, scrollTop: 0 }
    const start = startOf(sizes, 1, view, 10, 10)
    const out = pinchFrame(start, 0.5, 10, 10, view)
    // A page smaller than the view: no scroll at all.
    expect(out.scrollLeft).toBe(0)
    expect(out.scrollTop).toBe(0)
    const big = pinchFrame(start, 4, 800, 1100, view)
    const after = layoutPages(sizes, start.fit * 4, view.width)
    expect(big.scrollLeft).toBeGreaterThanOrEqual(0)
    expect(big.scrollLeft).toBeLessThanOrEqual(after.contentWidth - view.width + 1e-6)
    expect(big.scrollTop).toBeLessThanOrEqual(after.contentHeight - view.height + 1e-6)
  })

  it("makes no change for the same zoom with fingers that stay", () => {
    const sizes: PageSize[] = [{ width: 612, height: 792 }, { width: 612, height: 792 }]
    const view: PinchView = { width: 820, height: 1180, scrollLeft: 0, scrollTop: 300 }
    const start = startOf(sizes, 1, view, 300, 400)
    const frame = pinchFrame(start, 1, 300, 400, view)
    expect(frame.factor).toBe(1)
    expect(frame.tx).toBeCloseTo(0, 9)
    expect(frame.ty).toBeCloseTo(0, 9)
    expect(frame.scrollLeft).toBeCloseTo(view.scrollLeft, 9)
    expect(frame.scrollTop).toBeCloseTo(view.scrollTop, 9)
  })

  it("uses the same margin as the layout", () => {
    const sizes: PageSize[] = [{ width: 100, height: 100 }]
    const view: PinchView = { width: 50, height: 50, scrollLeft: 0, scrollTop: 0 }
    const start = startOf(sizes, 1, view, 0, 0)
    // The content is wider than the view, so the width is (widest + 2 margins) times the scale.
    const frame = pinchFrame(start, 2, 0, 0, view)
    const after = layoutPages(sizes, start.fit * 2, view.width)
    expect(after.contentWidth).toBeCloseTo((100 + 2 * PAGE_MARGIN) * start.fit * 2, 6)
    expect(frame.scrollLeft).toBeGreaterThanOrEqual(0)
  })
})
