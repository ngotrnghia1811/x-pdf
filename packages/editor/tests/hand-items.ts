import type { FlatPoints } from "../src/ink/point-codec"
import { freedrawItem, newItem, type SceneItem, type Stamp } from "../src/diagrams/hand-line"

// Helpers for the tests of the tools in a diagram (unit 4.9).

let counter = 0

export function stamp(id?: string): Stamp {
  counter += 1
  return { id: id ?? `item-${counter}`, seed: counter, nonce: 1000 + counter, now: 5000 + counter }
}

// A hand line along the given scene points. The width is the strokeWidth.
export function hand(id: string, points: FlatPoints, strokeWidth = 1): SceneItem {
  const made = freedrawItem(points, stamp(id), { color: "#1f4fbf", strokeWidth, opacity: 100 })
  if (!made) throw new Error("a hand line needs a point")
  return made
}

// A straight hand line from (x1, y) to (x2, y) with a point every 5 units.
export function flatHand(id: string, x1: number, x2: number, y: number, strokeWidth = 1): SceneItem {
  const points: number[] = []
  for (let x = x1; x <= x2; x += 5) points.push(x, y)
  return hand(id, points, strokeWidth)
}

export function box(id: string, x: number, y: number, width: number, height: number, type = "rectangle"): SceneItem {
  const item = newItem(stamp(id), type, x, y)
  item.width = width
  item.height = height
  return item
}

export function arrow(id: string, x: number, y: number, dx: number, dy: number): SceneItem {
  const item = newItem(stamp(id), "arrow", x, y)
  item.points = [
    [0, 0],
    [dx, dy],
  ]
  item.width = Math.abs(dx)
  item.height = Math.abs(dy)
  return item
}
