import { expect, it } from "vitest"
import { clampPanelWidth } from "../src/app/panel-width"

it("clamps a panel from 200 px to half the window", () => {
  expect(clampPanelWidth(50, 768, 256)).toBe(200)
  expect(clampPanelWidth(900, 768, 256)).toBe(384)
  expect(clampPanelWidth(330, 1180, 256)).toBe(330)
  expect(clampPanelWidth(null, 1180, 216)).toBe(216)
  expect(clampPanelWidth(NaN, 768, 256)).toBe(256)
  expect(clampPanelWidth(Infinity, 768, 256)).toBe(256)
  expect(clampPanelWidth(200, 320, 256)).toBe(160)
})
