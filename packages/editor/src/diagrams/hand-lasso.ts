import { pointBounds } from "../ink/eraser"
import { boxTouchesLoop, pathTouchesLoop } from "../ink/lasso-select"
import type { FlatPoints } from "../ink/point-codec"
import { itemPoints, type SceneItem } from "./hand-line"

// The lasso in a diagram (Q-A 2:3.3 line 6). A loop picks every element that it
// touches, with the "any part" rule of a PDF page (ink/lasso-select.ts). Then
// the Excalidraw handles move, resize and delete the picked elements. Pure code.
//
// WHY the outline and not the box: a big box that holds other parts must not be
// picked by a small loop inside it. A line, an arrow, a box, a diamond and an
// oval are picked by their outline. A text and a picture are picked by their box.

const OVAL_STEPS = 24

function turnAround(item: SceneItem, corners: [number, number][]): FlatPoints {
  const cx = item.x + item.width / 2
  const cy = item.y + item.height / 2
  const cos = Math.cos(item.angle)
  const sin = Math.sin(item.angle)
  return corners.flatMap(([x, y]) => [cx + (x - cx) * cos - (y - cy) * sin, cy + (x - cx) * sin + (y - cy) * cos])
}

// The outline of a shape as a closed path of points, or null for an element
// that the loop tests by its box.
function outlineOf(item: SceneItem): FlatPoints | null {
  const { x, y, width: w, height: h } = item
  switch (item.type) {
    case "rectangle":
    case "frame":
    case "magicframe":
      return turnAround(item, [[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]])
    case "diamond":
      return turnAround(item, [[x + w / 2, y], [x + w, y + h / 2], [x + w / 2, y + h], [x, y + h / 2], [x + w / 2, y]])
    case "ellipse": {
      const corners: [number, number][] = []
      for (let i = 0; i <= OVAL_STEPS; i++) {
        const t = (i / OVAL_STEPS) * Math.PI * 2
        corners.push([x + w / 2 + (Math.cos(t) * w) / 2, y + h / 2 + (Math.sin(t) * h) / 2])
      }
      return turnAround(item, corners)
    }
    default:
      return null
  }
}

function boxOf(item: SceneItem): { minX: number; minY: number; maxX: number; maxY: number } {
  return pointBounds(turnAround(item, [[item.x, item.y], [item.x + item.width, item.y], [item.x + item.width, item.y + item.height], [item.x, item.y + item.height]]), 0)
}

// The ids of the elements that the loop touches. A deleted element and a locked
// element stay out.
export function lassoPick(items: readonly SceneItem[], loop: FlatPoints): string[] {
  const ids: string[] = []
  for (const item of items) {
    if (item.isDeleted || item.locked) continue
    let hit: boolean
    if (item.points && item.points.length > 0) hit = pathTouchesLoop(itemPoints(item), loop)
    else {
      const outline = outlineOf(item)
      hit = outline ? pathTouchesLoop(outline, loop) : boxTouchesLoop(boxOf(item), loop)
    }
    if (hit) ids.push(item.id)
  }
  return ids
}
