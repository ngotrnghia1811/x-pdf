import { expect, it } from "vitest"
import { cornerHit } from "../src/ink/corner-hit"

const points = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 44 }, { x: 0, y: 44 }]

it("hits all corners over the full square target, not the box center", () => {
  expect(cornerHit(points, -21, -21)).toBe("nw")
  expect(cornerHit(points, 121, -21)).toBe("ne")
  expect(cornerHit(points, 121, 65)).toBe("se")
  expect(cornerHit(points, -21, 65)).toBe("sw")
  expect(cornerHit(points, 50, 22)).toBeNull()
  expect(cornerHit(points, -23, 0)).toBeNull()
  expect(cornerHit(points, 0, 23)).toBe("sw")
})
