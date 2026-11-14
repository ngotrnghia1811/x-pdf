import { expect, it } from "vitest"
import { FitReturn } from "../src/viewer/fit-return"

it("returns to the old zoom and place, not the scrolled fit place", () => {
  const memory = new FitReturn()
  const old = { zoom: 2.4, top: 950, left: 200 }
  expect(memory.tap(old)).toBeNull()
  expect(memory.available).toBe(true)
  expect(memory.tap({ zoom: 1, top: 2000, left: 0 })).toEqual(old)
  expect(memory.available).toBe(false)
})
it("drops a return after a zoom change and starts empty for another PDF", () => {
  const memory = new FitReturn()
  memory.tap({ zoom: 2, top: 50, left: 60 })
  memory.clear()
  expect(memory.available).toBe(false)
  expect(new FitReturn().available).toBe(false)
})
