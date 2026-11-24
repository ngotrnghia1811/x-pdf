import { HOLD_SLOP_PX } from "./hold-detector"
import type { FlatPoints } from "./point-codec"
import type { InkTool } from "./stroke-model"

// Why a hold did not snap (unit 4.12 part C). Pure code, no DOM.
//
// WHY: the user said "also sometime the snapping does not work?" (Q-A 2:12.4). The
// snap limits stay as they are. This file only names the rule that refused a stroke,
// with the measured value and the limit, so that one rule change can rest on numbers
// from the iPad (Q-A 2:14.4). shape-detect.ts collects the misses. The log line is
// written by shape-log.ts.

export type ShapeRule =
  | "few-points" // fewer than 3 points
  | "no-scale" // the view has no size yet
  | "path-short" // the whole path is shorter than the smallest shape
  | "line-short" // the chord is shorter than the smallest shape
  | "line-bow" // a point is too far from the chord
  | "line-path" // the path is much longer than the chord
  | "close-gap" // the end is too far from the start
  | "turns-low" // the path goes around its center less than 0.85 times
  | "turns-high" // more than 1.4 times
  | "box-degenerate" // the points have no area
  | "box-sides" // a side of the box has too few points
  | "box-error" // the points are too far from the box
  | "box-size" // the short side is shorter than the smallest shape
  | "box-aspect" // the short side is less than 10 percent of the long side
  | "oval-fit" // no oval fits the points
  | "oval-error" // the points are too far from the oval
  | "oval-size"
  | "oval-aspect"
  | "hold-moved" // the pen moved more than 4 px after a pause

// "pts" is a count of points, "turns" is a count of turns around the center.
export type MissUnit = "px" | "%" | "x" | "turns" | "pts" | ""

export interface ShapeMiss {
  rule: ShapeRule
  // Null when the rule has no number (a degenerate fit).
  value: number | null
  limit: number | null
  unit: MissUnit
  // How far the stroke was from passing. 1 is on the limit. A larger number is farther.
  // The nearest miss is the one that a small change of the rule would turn into a snap.
  over: number
}

// A value above the limit refuses the stroke.
export function maxMiss(rule: ShapeRule, value: number, limit: number, unit: MissUnit): ShapeMiss {
  return { rule, value, limit, unit, over: limit > 0 ? value / limit : Infinity }
}

// A value below the limit refuses the stroke.
export function minMiss(rule: ShapeRule, value: number, limit: number, unit: MissUnit): ShapeMiss {
  return { rule, value, limit, unit, over: value > 0 ? limit / value : Infinity }
}

export function plainMiss(rule: ShapeRule): ShapeMiss {
  return { rule, value: null, limit: null, unit: "", over: Infinity }
}

// The miss that is nearest to a pass. The first one wins a tie.
export function nearestMiss(misses: readonly ShapeMiss[]): ShapeMiss | null {
  let best: ShapeMiss | null = null
  for (const miss of misses) if (!best || miss.over < best.over) best = miss
  return best
}

function family(rule: ShapeRule): "box" | "oval" | null {
  if (rule.startsWith("box-")) return "box"
  if (rule.startsWith("oval-")) return "oval"
  return null
}

// WHY: a box and an oval are tried on the same stroke. When the nearest miss is a box
// rule, the nearest oval rule tells the other half (the user may have meant either).
export function otherShapeMiss(primary: ShapeMiss, misses: readonly ShapeMiss[]): ShapeMiss | null {
  const own = family(primary.rule)
  if (!own) return null
  return nearestMiss(misses.filter((miss) => {
    const other = family(miss.rule)
    return other !== null && other !== own
  }))
}

function amount(value: number | null, unit: MissUnit): string {
  if (value === null) return "none"
  if (!Number.isFinite(value)) return "inf"
  const digits = unit === "x" || unit === "turns" ? 2 : 1
  return `${Number(value.toFixed(digits))}${unit}`
}

// For example "rule=box-error value=8.1% limit=6.5%".
export function missFields(miss: ShapeMiss): string {
  if (miss.value === null) return `rule=${miss.rule}`
  return `rule=${miss.rule} value=${amount(miss.value, miss.unit)} limit=${amount(miss.limit, miss.unit)}`
}

// The size of a stroke on the screen, for example "180x95" (screen px, rounded).
// WHY the size: it tells a small mark from a large drawing, and the limits depend on it.
export function strokeSize(points: FlatPoints, scale: number): string {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (let i = 0; i + 1 < points.length; i += 2) {
    const x = points[i] as number
    const y = points[i + 1] as number
    minX = Math.min(minX, x)
    maxX = Math.max(maxX, x)
    minY = Math.min(minY, y)
    maxY = Math.max(maxY, y)
  }
  if (!(maxX >= minX) || !(scale > 0)) return "0x0"
  return `${Math.round((maxX - minX) * scale)}x${Math.round((maxY - minY) * scale)}`
}

// The text of the "shape-miss" log line for a stroke that did not snap. The log adds
// the kind "shape-miss" in front. Example:
// "pen size=180x95 rule=box-error value=8.1% limit=6.5% also=oval-error:7.2%/6%".
export function shapeMissText(tool: InkTool, points: FlatPoints, scale: number, misses: readonly ShapeMiss[]): string | null {
  const primary = nearestMiss(misses)
  if (!primary) return null
  const other = otherShapeMiss(primary, misses)
  const also = other && other.value !== null ? ` also=${other.rule}:${amount(other.value, other.unit)}/${amount(other.limit, other.unit)}` : other ? ` also=${other.rule}` : ""
  return `${tool} size=${strokeSize(points, scale)} ${missFields(primary)}${also}`
}

// The text of the line for a pen that moved after a pause. `snaps` says what the stroke
// looked like at that moment: the kind of the shape that it would have made, or "none".
export function holdMovedText(tool: InkTool, points: FlatPoints, scale: number, movedPx: number, pausedMs: number, snaps: string): string {
  return `${tool} size=${strokeSize(points, scale)} ${missFields(maxMiss("hold-moved", movedPx, HOLD_SLOP_PX, "px"))} paused=${Math.round(pausedMs)}ms shape=${snaps}`
}
