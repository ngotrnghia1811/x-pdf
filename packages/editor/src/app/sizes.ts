import { TEXT_SIZE } from "../ink/page-items"
import type { InkTool } from "../ink/stroke-model"

// The tools that have a size. The lasso has none.
export type SizedTool = InkTool | "eraser" | "text"

// The size ranges of the slider in the toolbar (Q-A 7.3, Q-A 7.4 line 1).
// Pure code.
//
// - Pen and highlighter: the stroke width in page units (1 unit is 1/72 inch
//   on a printed page). The defaults are the old "Medium" dots.
// - Text: the size of the font in points, which are page units (unit 3.1).
// - Eraser: the radius in CSS pixels. WHY screen pixels: the eraser stays the
//   same size under the stylus at every zoom, as in unit 1.1.

export interface SizeRange {
  min: number
  max: number
  step: number
  default: number
}

export const SIZE_RANGES: Record<SizedTool, SizeRange> = {
  pen: { min: 0.4, max: 8, step: 0.2, default: 2 },
  highlighter: { min: 4, max: 30, step: 0.2, default: 12 },
  eraser: { min: 4, max: 40, step: 1, default: 8 },
  text: { min: TEXT_SIZE.min, max: TEXT_SIZE.max, step: TEXT_SIZE.step, default: TEXT_SIZE.default },
}

// A size on the steps of the range. WHY a clamp and no reset: a size that
// an older build saved (for example the pen "Bold" 3.5) stays when it fits,
// and comes to the nearest end when it does not.
export function clampSize(tool: SizedTool, value: unknown): number {
  const range = SIZE_RANGES[tool]
  if (typeof value !== "number" || !Number.isFinite(value)) return range.default
  return snapSize(range, value)
}

// The nearest step of the range.
export function snapSize(range: SizeRange, value: number): number {
  const stepped = range.min + Math.round((value - range.min) / range.step + 1e-9) * range.step
  const clamped = Math.min(range.max, Math.max(range.min, stepped))
  // WHY the rounding: 0.2 steps add small float errors (Q-A 25.6).
  return Math.round(clamped * 1000) / 1000
}

// The text of a size next to the slider: "2", "0.5", "12".
export function sizeText(value: number, decimal = false): string {
  return decimal || !Number.isInteger(value) ? value.toFixed(1) : String(value)
}
