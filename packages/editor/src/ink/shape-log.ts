import { clientLog } from "../app/client-log-setup"
import { detectShape, explainShape, type DetectedShape } from "./shape-detect"
import { holdMovedText, shapeMissText } from "./shape-miss"
import type { FlatPoints } from "./point-codec"
import type { InkTool } from "./stroke-model"

// The two lines of the hub log that tell why a hold did not snap (unit 4.12 part C).
// Both callers (the PDF view and the diagram hand tools) use these two functions, so a
// PDF and a diagram write the same lines (Q-A 2:14.4 line 1).
// The kind is "shape-miss". The client log keeps its cap of 200 lines for each hour.

// The hold ended and the stroke is a shape or it is not. Returns the shape, and writes one
// line when there is none. It never changes what snaps: explainShape gives the same shape
// as detectShape.
export function shapeOrLogMiss(points: FlatPoints, scale: number, tool: InkTool): DetectedShape | null {
  const found = explainShape(points, scale, tool)
  if (found.shape) return found.shape
  const text = shapeMissText(tool, points, scale, found.misses)
  if (text) clientLog.add("shape-miss", text)
  return null
}

// The pen was nearly still and then moved. `shape` in the line says whether the stroke
// looked like a shape at that moment, so that the line tells a lost snap from a pause
// in a plain stroke.
export function logHoldMoved(points: FlatPoints, scale: number, tool: InkTool, pausedMs: number, movedPx: number): void {
  const found = detectShape(points, scale, tool)
  clientLog.add("shape-miss", holdMovedText(tool, points, scale, movedPx, pausedMs, found ? found.kind : "none"))
}
