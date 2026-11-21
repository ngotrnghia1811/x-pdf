import { splitStroke, sweepHitsStroke, type EraserSweep } from "../ink/eraser"
import type { FlatPoints } from "../ink/point-codec"
import { scribbledIds } from "../ink/scribble-erase"
import { freedrawItem, isHandLine, itemPoints, shownWidth, touched, type SceneItem, type Stamp } from "./hand-line"

// The eraser and the scribble in a diagram (Q-A 2:3.3 line 4, Q-A 2:4.3 line 1).
// Pure code: the unit tests run it with no page.
//
// WHY only hand lines: a box, an arrow or a text must never go by a slip. Each
// function here looks at elements of type "freedraw" and leaves every other
// element out. A locked line stays too, because the user locked it.

function erasable(item: SceneItem): boolean {
  return isHandLine(item) && !item.locked
}

// The sweep of the eraser in scene units. The radius is in screen pixels.
export function sweepOf(ax: number, ay: number, bx: number, by: number, radiusPx: number, zoom: number): EraserSweep {
  return { ax, ay, bx, by, radius: radiusPx / zoom }
}

// The ids of the hand lines that the sweep touches (the mode "Whole").
export function wholeHits(items: readonly SceneItem[], sweep: EraserSweep): string[] {
  return items.filter((item) => erasable(item) && sweepHitsStroke(itemPoints(item), shownWidth(item), sweep)).map((item) => item.id)
}

// The change that the mode "Part" makes: the ids that go and the pieces that
// stay. A piece keeps the color, the width and the opacity of its line.
export interface PartCut {
  remove: string[]
  add: SceneItem[]
}

export function partCut(items: readonly SceneItem[], sweep: EraserSweep, stamp: () => Stamp): PartCut {
  const cut: PartCut = { remove: [], add: [] }
  for (const item of items) {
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
