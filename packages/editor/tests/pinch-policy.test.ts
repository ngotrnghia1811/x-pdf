import { describe, expect, it } from "vitest"
import { canFling, nearestPages } from "../src/viewer/pinch-policy"

describe("glide rule (Q-A 25.5, Q-A 2:8.7 line 3)", () => {
  it("never glides after two fingers or more, also a small pan and a fast last finger", () => {
    for (const fingers of [2, 3, 5]) for (const age of [0, 1, 20, 79, 80, 1000]) expect(canFling(fingers, true, age)).toBe(false)
  })
  it("keeps the glide of a fresh one-finger scroll", () => {
    expect(canFling(1, true, 20)).toBe(true)
    expect(canFling(1, true, 79)).toBe(true)
    expect(canFling(1, true, 80)).toBe(false)
    expect(canFling(1, false, 0)).toBe(false)
    expect(canFling(0, true, 0)).toBe(true)
  })
  it("renders the page under the fingers, then its nearest neighbors", () => {
    expect(nearestPages([0, 1, 2, 3, 4, 5], 3)).toEqual([3, 2, 4, 1, 5, 0])
    expect(nearestPages([], 3)).toEqual([])
    expect(nearestPages([0, 1, 2], 0)).toEqual([0, 1, 2])
  })
})
