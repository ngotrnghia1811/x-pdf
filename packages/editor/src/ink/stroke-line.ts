import type { FlatPoints } from "./point-codec"
import type { ShapeKind } from "./stroke-model"

export type LineCommand = { op: "M" | "L"; x: number; y: number } | { op: "Q"; cx: number; cy: number; x: number; y: number }

// WHY causal curves: a new sample must never pull back ink that was already shown.
// Each short curve ends at its real sample. Only its control uses the previous tangent.
// The 0.15-unit limit softens sample noise without making a trailing tip.
export function linePiece(points: FlatPoints, index: number, shape?: ShapeKind): LineCommand | null {
  if (index < 2 || index + 1 >= points.length) return null
  const x = points[index] as number
  const y = points[index + 1] as number
  const ax = points[index - 2] as number
  const ay = points[index - 1] as number
  if (shape || index < 4) return { op: "L", x, y }
  const dx = x - ax
  const dy = y - ay
  const px = ax - (points[index - 4] as number)
  const py = ay - (points[index - 3] as number)
  const length = Math.hypot(dx, dy)
  const previous = Math.hypot(px, py)
  if (length === 0 || previous === 0) return { op: "L", x, y }
  const weight = Math.min(0.15, length * 0.15)
  return { op: "Q", cx: (ax + x) / 2 + (px / previous - dx / length) * weight, cy: (ay + y) / 2 + (py / previous - dy / length) * weight, x, y }
}

export function lineCommands(points: FlatPoints, shape?: ShapeKind): LineCommand[] {
  if (points.length < 2) return []
  const commands: LineCommand[] = [{ op: "M", x: points[0] as number, y: points[1] as number }]
  for (let i = 2; i + 1 < points.length; i += 2) {
    if (points[i] === points[i - 2] && points[i + 1] === points[i - 1]) continue
    const command = linePiece(points, i, shape)
    if (command) commands.push(command)
  }
  return commands
}

// WHY CSS pixels: lifting jitter has the same visible size at every zoom.
export const LIFT_JITTER_PX = 2
export function keepLiftPoint(points: FlatPoints, x: number, y: number, scale: number): boolean {
  if (points.length < 2) return true
  return Math.hypot(x - (points[points.length - 2] as number), y - (points[points.length - 1] as number)) * scale > LIFT_JITTER_PX
}
