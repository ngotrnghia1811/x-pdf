import { describe, expect, it } from "vitest"
import { detailRect } from "../src/viewer/detail-rect"
import { MAX_CANVAS_PIXELS } from "../src/viewer/layout"

describe("the sharp detail rectangle", () => {
  it("adds a 48 CSS pixel margin and keeps device sharpness", () => {
    const rect = detailRect({ width: 600, height: 800 }, { x: 100, y: 200, width: 150, height: 200 }, 4, 2)
    expect(rect).toMatchObject({ x: 88, y: 188, width: 174, height: 224, pixelsPerUnit: 8 })
  })
  it("clamps to the page and skips a page outside the view", () => {
    expect(detailRect({ width: 600, height: 800 }, { x: -10, y: -10, width: 700, height: 900 }, 4, 2)).toMatchObject({ x: 0, y: 0, width: 600, height: 800 })
    expect(detailRect({ width: 600, height: 800 }, { x: 700, y: 900, width: 50, height: 50 }, 4, 2)).toBeNull()
  })
  it("keeps random and extreme rectangles below the single canvas cap", () => {
    let seed = 34
    const rand = (): number => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32 }
    for (let i = 0; i < 500; i++) {
      const rect = detailRect({ width: 10000, height: 10000 }, { x: rand() * 9000, y: rand() * 9000, width: rand() * 4000 + 1, height: rand() * 4000 + 1 }, 4, 3)
      expect(rect).not.toBeNull()
      if (!rect) continue
      expect(rect.pixelWidth * rect.pixelHeight).toBeLessThanOrEqual(MAX_CANVAS_PIXELS)
      expect(rect.x + rect.width).toBeLessThanOrEqual(10000)
      expect(rect.y + rect.height).toBeLessThanOrEqual(10000)
    }
  })
})
