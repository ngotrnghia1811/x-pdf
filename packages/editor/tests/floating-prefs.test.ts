import { expect, it } from "vitest"
import { defaultFloatingPrefs, floatingFraction, floatingPlace, parseFloatingPrefs } from "../src/app/floating-prefs"

it("starts off with the eight drawing controls (Q-A 25.7)", () => {
  const prefs = defaultFloatingPrefs()
  expect(prefs.enabled).toBe(false)
  expect(prefs.buttons).toEqual(["pen", "highlighter", "eraser", "lasso", "color", "size", "undo", "redo"])
  expect(new Set(prefs.order).size).toBe(prefs.order.length)
  expect(parseFloatingPrefs(null)).toEqual(prefs)
  expect(parseFloatingPrefs({ buttons: ["pen", "pen", "bad"], x: Infinity, y: -1 })).toMatchObject({ buttons: ["pen"], x: 0.5, y: 0 })
})
it("keeps row, column and folded bars inside changing windows", () => {
  for (const [vw, vh] of [[768, 1024], [1180, 820], [360, 640], [1590, 1160]] as const) {
    for (const [w, h] of [[520, 60], [60, 520], [60, 60]] as const) {
      if (w + 16 > vw || h + 16 > vh) continue
      for (let n = 0; n <= 100; n++) {
        const f = n / 100
        const place = floatingPlace(f, f, w, h, vw as number, vh as number)
        expect(place.left).toBeGreaterThanOrEqual(8)
        expect(place.top).toBeGreaterThanOrEqual(8)
        expect(place.left + (w as number)).toBeLessThanOrEqual((vw as number) - 8 + 1e-8)
        expect(place.top + (h as number)).toBeLessThanOrEqual((vh as number) - 8 + 1e-8)
        expect(floatingFraction(place.left, w as number, vw as number)).toBeCloseTo(f)
      }
    }
  }
})
