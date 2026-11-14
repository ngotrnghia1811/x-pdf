import { expect, it } from "vitest"
import { clampSize, SIZE_RANGES, sizeText, snapSize } from "../src/app/sizes"

it("uses 0.2 steps and one decimal for pen and highlighter (Q-A 25.6)", () => {
  expect(SIZE_RANGES.pen).toMatchObject({ min: 0.4, max: 8, step: 0.2 })
  expect(SIZE_RANGES.highlighter).toMatchObject({ min: 4, max: 30, step: 0.2 })
  expect(sizeText(2, true)).toBe("2.0")
  expect(sizeText(8)).toBe("8")
  expect(clampSize("pen", 3.5)).toBe(3.6)
  expect(clampSize("highlighter", 12.1)).toBe(12.2)
  expect(clampSize("eraser", 8.4)).toBe(8)
  for (const range of Object.values(SIZE_RANGES)) {
    for (let i = 0; i <= (range.max - range.min) / range.step; i++) {
      const value = snapSize(range, range.min + i * range.step)
      expect(snapSize(range, value)).toBe(value)
      expect(value).toBeGreaterThanOrEqual(range.min)
      expect(value).toBeLessThanOrEqual(range.max)
    }
  }
})
