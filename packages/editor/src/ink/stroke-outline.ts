import { getStroke, type StrokeOptions } from "perfect-freehand"
import type { FlatPoints } from "./point-codec"
import { strokeShape, type ShapeKind, type StrokeItem } from "./stroke-model"
import { strokePoints } from "./stroke-model"

// The outline of a stroke, made by perfect-freehand 1.2.3.
//
// WHY these options: the stylus sends no pressure (R32), and the user picked
// lines of even width (Q-A 5.2). Thinning 0 keeps the width the same along the
// whole line. No taper, so the ends are round and as wide as the line.
//
// WHY smoothing 0 and streamline 0 for a shape: both pull the line toward the
// middle of a sharp turn. They round the corners of a clean box. The points of
// a shape are exact and dense, so they need no smoothing.
//
// This is the one place that picks the options. The page, the live layer, the
// pictures and Export all call it, so a shape looks the same everywhere.

export function outlineOptions(width: number, last: boolean, shape?: ShapeKind): StrokeOptions {
  const sharp = shape !== undefined
  return {
    size: width,
    thinning: 0,
    smoothing: sharp ? 0 : 0.5,
    streamline: sharp ? 0 : 0.5,
    simulatePressure: false,
    start: { taper: 0, cap: true },
    end: { taper: 0, cap: true },
    last,
  }
}

// The outline as a list of [x, y] points, in the units of the input.
export function strokeOutline(points: FlatPoints, width: number, last: boolean, shape?: ShapeKind): number[][] {
  const input: number[][] = []
  for (let i = 0; i + 1 < points.length; i += 2) input.push([points[i] as number, points[i + 1] as number])
  return getStroke(input, outlineOptions(width, last, shape))
}

// The outline of a saved stroke.
export function savedOutline(stroke: StrokeItem): number[][] {
  return strokeOutline(strokePoints(stroke), stroke.width, true, strokeShape(stroke))
}
