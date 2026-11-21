import { pointBounds } from "./eraser"
import type { InkDoc } from "./ink-doc"
import { boxTouchesLoop, pathTouchesLoop, pointInLoop } from "./lasso-select"
import type { Box } from "./lasso-transform"
import type { PageItem } from "./page-items"
import type { FlatPoints } from "./point-codec"
import { detectScribble } from "./scribble-detect"
import { strokePoints, type StrokeItem } from "./stroke-model"

// Scribble to erase (unit 4.6): what a scribble deletes. The rule is pure code.
// `eraseByScribble` applies it to the ink document.
//
// What goes (Q-A 24.3 line 4): each pen or highlighter stroke and each text
// highlight that the scribble touches AND whose middle lies inside the
// scribble area.
// What stays (Q-A 24.3 line 6): text boxes, comments and pictures. The user
// deletes them with the lasso.
//
// WHY the middle: a long line that the scribble only crosses must stay. Its
// middle lies far from the scribble. A word that the scribble covers has its
// middle under the scribble.
//
// The middle of a stroke is the center of its bounds. The middle of a highlight
// is the center of the bounds of all its word boxes.

export interface ScribbleTargets {
  strokes: string[]
  items: string[]
}

function centerInside(area: FlatPoints, box: Box): boolean {
  return pointInLoop(area, (box.minX + box.maxX) / 2, (box.minY + box.maxY) / 2)
}

// The ids of the lines that a scribble area deletes: the middle of the line
// lies inside the area and the line touches it. A diagram uses the same rule
// for its hand lines (unit 4.9), so the rule has one place.
export function scribbledIds(area: FlatPoints, lines: readonly { id: string; points: FlatPoints }[]): string[] {
  return lines.filter((line) => centerInside(area, pointBounds(line.points, 0)) && pathTouchesLoop(line.points, area)).map((line) => line.id)
}

// The ids of the strokes and highlights that the scribble area deletes.
export function scribbleTargets(area: FlatPoints, strokes: readonly StrokeItem[], items: readonly PageItem[]): ScribbleTargets {
  const found: ScribbleTargets = { strokes: scribbledIds(area, strokes.map((stroke) => ({ id: stroke.id, points: strokePoints(stroke) }))), items: [] }
  for (const item of items) {
    if (item.kind !== "hl" || item.boxes.length < 4) continue
    const boxes: Box[] = []
    for (let i = 0; i + 3 < item.boxes.length; i += 4) {
      const x = item.boxes[i] as number
      const y = item.boxes[i + 1] as number
      boxes.push({ minX: x, minY: y, maxX: x + (item.boxes[i + 2] as number), maxY: y + (item.boxes[i + 3] as number) })
    }
    const whole = {
      minX: Math.min(...boxes.map((b) => b.minX)),
      minY: Math.min(...boxes.map((b) => b.minY)),
      maxX: Math.max(...boxes.map((b) => b.maxX)),
      maxY: Math.max(...boxes.map((b) => b.maxY)),
    }
    if (centerInside(area, whole) && boxes.some((box) => boxTouchesLoop(box, area))) found.items.push(item.id)
  }
  return found
}

// Runs at pen up with the points of the finished stroke. It returns true when
// the stroke was a scribble that deleted something. The caller must then not
// save the stroke. It returns false when the stroke is not a scribble or
// covers nothing, so the stroke stays as drawn (Q-A 24.3 line 3).
//
// The delete is one undo step: the strokes and the highlights go together.
export function eraseByScribble(ink: InkDoc, key: string, points: FlatPoints, scale: number, width: number): boolean {
  const scribble = detectScribble(points, scale, width)
  if (!scribble) return false
  const found = scribbleTargets(scribble.area, ink.strokes(key), ink.items.list(key))
  if (found.strokes.length + found.items.length === 0) return false
  ink.endStep()
  if (found.strokes.length > 0) ink.replaceStrokes(key, new Map(found.strokes.map((id) => [id, null])))
  if (found.items.length > 0) ink.items.update(key, new Map(found.items.map((id) => [id, null])))
  ink.endStep()
  return true
}
