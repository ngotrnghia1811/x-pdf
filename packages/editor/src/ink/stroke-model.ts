import { decodePoints, encodePoints, type FlatPoints } from "./point-codec"

// One saved stroke, as it sits in the Yjs array of its page.
//
// WHY a plain object that never changes: Yjs merges a plain object as one
// item. Two devices can never write half of a stroke each. An erase removes
// the object, and a part erase inserts new objects for the pieces.
//
// The points are in the page space of pdf.js at scale 1, with the rotation of
// the page applied (page.getViewport({ scale: 1 })). The origin is the top
// left corner, and y goes down. Export in step 2 maps them back to PDF space.

export const STROKE_FORMAT = 1

export type InkTool = "pen" | "highlighter"

// The clean shape that hold to shape made (unit 2.2). A circle is an "ellipse".
export type ShapeKind = "line" | "box" | "ellipse"

// WHY a check: another version can write another word. Then the stroke is a
// normal stroke.
export function readShape(value: unknown): ShapeKind | undefined {
  return value === "line" || value === "box" || value === "ellipse" ? value : undefined
}

export interface StrokeItem {
  v: number // format version
  id: string
  tool: InkTool
  color: string // CSS hex color, for example "#1f4fbf"
  width: number // page units
  pts: Uint8Array // see point-codec.ts
  dev: string // the id of the device that drew the stroke
  t: number // the time of pen up, in ms since 1970
  // Set when the points are a clean shape. The outline then keeps its sharp
  // corners (stroke-outline.ts). WHY an optional field and not a new version:
  // an older build ignores the field and draws the stroke as a normal stroke.
  shape?: ShapeKind
}

export function randomId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12))
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")
}

// `id` is the id of the live stroke, when the view made one.
export function makeStroke(input: { id?: string; tool: InkTool; color: string; width: number; points: FlatPoints; device: string; time: number; shape?: ShapeKind }): StrokeItem {
  const stroke: StrokeItem = { v: STROKE_FORMAT, id: input.id ?? randomId(), tool: input.tool, color: input.color, width: input.width, pts: encodePoints(input.points), dev: input.device, t: input.time }
  // WHY not `shape: undefined`: the document would store the empty field.
  if (input.shape) stroke.shape = input.shape
  return stroke
}

// A piece of a stroke after a part erase. It keeps the look and the device of
// the stroke, and gets a new id. WHY it keeps the shape: the pieces of a box
// then keep the sharp corners that the box had.
export function strokePiece(stroke: StrokeItem, points: FlatPoints): StrokeItem {
  return { ...stroke, id: randomId(), pts: encodePoints(points) }
}

// A copy of the stroke with other points, a new id and the same look. The
// lasso uses it to move, scale and recolor (a stroke never changes in place).
export function strokeCopy(stroke: StrokeItem, change: { points?: FlatPoints; width?: number; color?: string }): StrokeItem {
  const copy: StrokeItem = { ...stroke, id: randomId() }
  if (change.points) copy.pts = encodePoints(change.points)
  if (change.width !== undefined) copy.width = change.width
  if (change.color !== undefined) copy.color = change.color
  return copy
}

// The shape of a stroke, or undefined for a normal stroke.
export function strokeShape(stroke: StrokeItem): ShapeKind | undefined {
  return readShape(stroke.shape)
}

// WHY the checks: a stroke can come from another device with a newer format.
// The page skips what it cannot read and never fails on it.
export function isStrokeItem(value: unknown): value is StrokeItem {
  if (typeof value !== "object" || value === null) return false
  const s = value as Partial<StrokeItem>
  return s.v === STROKE_FORMAT && typeof s.id === "string" && (s.tool === "pen" || s.tool === "highlighter") && typeof s.color === "string" && typeof s.width === "number" && s.pts instanceof Uint8Array
}

// WHY a cache: the eraser and the page drawing read the points of every
// stroke on each move. Yjs keeps the same object for an item, so a WeakMap
// decodes each stroke once. Callers must not change the returned list.
const pointCache = new WeakMap<StrokeItem, FlatPoints>()

export function strokePoints(stroke: StrokeItem): FlatPoints {
  let points = pointCache.get(stroke)
  if (!points) {
    points = decodePoints(stroke.pts)
    pointCache.set(stroke, points)
  }
  return points
}
