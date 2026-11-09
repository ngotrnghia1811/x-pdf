import { CORNERS, type Corner } from "./lasso-transform"

export const CORNER_TARGET = 44

// WHY a square: the hit rule must equal the visible button's 44 px target.
export function cornerHit(points: readonly { x: number; y: number }[], x: number, y: number): Corner | null {
  let best = Infinity
  let hit: Corner | null = null
  points.forEach((point, index) => {
    const dx = Math.abs(point.x - x)
    const dy = Math.abs(point.y - y)
    const distance = dx * dx + dy * dy
    if (dx <= CORNER_TARGET / 2 && dy <= CORNER_TARGET / 2 && distance < best) {
      hit = CORNERS[index] ?? null
      best = distance
    }
  })
  return hit
}
