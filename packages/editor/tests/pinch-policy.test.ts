import { describe, expect, it } from "vitest"
import { canFling, nearestPages } from "../src/viewer/pinch-policy"

describe("pinch lift policy (Q-A 25.5)", () => {
  it("never flings after a zoom, including a fast last finger", () => {
    for (const age of [0, 1, 20, 79, 80, 1000]) expect(canFling(true, true, age)).toBe(false)
  })
  it("keeps a fresh one or two finger scroll fling", () => {
    expect(canFling(false, true, 20)).toBe(true)
    expect(canFling(false, true, 80)).toBe(false)
    expect(canFling(false, false, 0)).toBe(false)
  })
  it("renders the page under the fingers, then its nearest neighbors", () => {
    expect(nearestPages([0, 1, 2, 3, 4, 5], 3)).toEqual([3, 2, 4, 1, 5, 0])
    expect(nearestPages([], 3)).toEqual([])
    expect(nearestPages([0, 1, 2], 0)).toEqual([0, 1, 2])
  })
})
