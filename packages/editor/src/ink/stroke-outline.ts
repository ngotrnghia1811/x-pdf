import { getStroke, type StrokeOptions } from "perfect-freehand"
import type { FlatPoints } from "./point-codec"

// The outline of a stroke, made by perfect-freehand 1.2.3.
//
// WHY these options: the stylus sends no pressure (R32), and the user picked
// lines of even width (Q-A 5.2). Thinning 0 keeps the width the same along the
// whole line. No taper, so the ends are round and as wide as the line.

export function outlineOptions(width: number, last: boolean): StrokeOptions {
  return {
    size: width,
    thinning: 0,
    smoothing: 0.5,
    streamline: 0.5,
    simulatePressure: false,
    start: { taper: 0, cap: true },
    end: { taper: 0, cap: true },
    last,
  }
}

// The outline as a list of [x, y] points, in the units of the input.
export function strokeOutline(points: FlatPoints, width: number, last: boolean): number[][] {
  const input: number[][] = []
  for (let i = 0; i + 1 < points.length; i += 2) input.push([points[i] as number, points[i + 1] as number])
  return getStroke(input, outlineOptions(width, last))
}
