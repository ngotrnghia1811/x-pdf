import { splitStroke, sweepHitsStroke, type EraserSweep } from "../ink/eraser"
import type { FlatPoints } from "../ink/point-codec"
import { scribbledIds } from "../ink/scribble-erase"
import { freedrawItem, isHandLine, itemPoints, shownWidth, touched, type SceneItem, type Stamp } from "./hand-line"
import { isPenShape, shapeOutline } from "./hand-shape"

// The eraser and the scribble in a diagram (Q-A 2:3.3 line 4, Q-A 2:4.3 line 1).
// Pure code: the unit tests run it with no page.
//
// WHY only hand lines and pen shapes: a box, an arrow or a text of the
// Excalidraw tools must never go by a slip. Each function here looks at
// elements of type "freedraw", and the eraser also at the shapes that the pen
// made with a hold (Q-A 2:7.3). It leaves every other element out. A locked
// element stays too, because the user locked it.

function erasable(item: SceneItem): boolean {
  return isHandLine(item) && !item.locked
}

function erasableShape(item: SceneItem): boolean {
  return isPenShape(item) && !item.locked
}

// A pen shape goes whole when the sweep touches its outline. Its strokeWidth
// is drawn as it is, so it is the width on the scene.
function shapeHit(item: SceneItem, sweep: EraserSweep): boolean {
  return erasableShape(item) && sweepHitsStroke(shapeOutline(item), item.strokeWidth, sweep)
}

// The sweep of the eraser in scene units. The radius is in screen pixels.
export function sweepOf(ax: number, ay: number, bx: number, by: number, radiusPx: number, zoom: number): EraserSweep {
  return { ax, ay, bx, by, radius: radiusPx / zoom }
}

// The ids of the hand lines and pen shapes that the sweep touches (the mode "Whole").
export function wholeHits(items: readonly SceneItem[], sweep: EraserSweep): string[] {
  return items.filter((item) => (erasable(item) && sweepHitsStroke(itemPoints(item), shownWidth(item), sweep)) || shapeHit(item, sweep)).map((item) => item.id)
}

// The change that the mode "Part" makes: the ids that go and the pieces that
// stay. A piece keeps the color, the width and the opacity of its line. A pen
// shape is never cut. It goes whole, as in the mode "Whole".
export interface PartCut {
  remove: string[]
  add: SceneItem[]
}

export function partCut(items: readonly SceneItem[], sweep: EraserSweep, stamp: () => Stamp): PartCut {
  const cut: PartCut = { remove: [], add: [] }
  for (const item of items) {
    if (shapeHit(item, sweep)) {
      cut.remove.push(item.id)
      continue
    }
    if (!erasable(item)) continue
    const pieces = splitStroke(itemPoints(item), shownWidth(item), sweep)
    if (!pieces) continue
    cut.remove.push(item.id)
    for (const piece of pieces) {
      const made = freedrawItem(piece, stamp(), { color: item.strokeColor, strokeWidth: item.strokeWidth, opacity: item.opacity }, item)
      if (made) cut.add.push(made)
    }
  }
  return cut
}

// The ids of the hand lines that a scribble area deletes. The rule is the one
// of a PDF page (ink/scribble-erase.ts).
export function scribbledLines(area: FlatPoints, items: readonly SceneItem[]): string[] {
  return scribbledIds(
    area,
    items.filter(erasable).map((item) => ({ id: item.id, points: itemPoints(item) })),
  )
}

// A copy of the element that shows as deleted. Excalidraw keeps deleted
// elements, so Undo brings the line back.
export function deletedCopy(item: SceneItem, stamp: Pick<Stamp, "nonce" | "now">): SceneItem {
  return touched(item, { isDeleted: true }, stamp)
}
