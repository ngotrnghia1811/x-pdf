import type { InkTool } from "../ink/stroke-model"
import { randomId } from "../ink/stroke-model"
import type { FlatPoints } from "../ink/point-codec"

// A hand line is a free line inside a diagram: an Excalidraw element of type
// "freedraw" (Q-A 2:4.3). This file makes the element of a stroke of the x-pdf
// pen or highlighter. Pure code: the unit tests run it with no page.

// WHY 0.55: Excalidraw draws a freedraw line with the width of its pressure.
// The stylus sends no pressure (R32), and a mouse sends 0.5, which Excalidraw
// takes as "simulate the pressure" (thin and thick by speed). One value other
// than 0.5 for every point makes an even width (Q-A 5.2, unit 4.8).
export const EVEN_PRESSURE = 0.55

// WHY 96 / 72: a pen width is in page units (1/72 inch). A PDF page at 100%
// shows 96 CSS pixels for one inch, so one page unit is 4/3 pixels. A hand line
// of the same size then looks as thick at zoom 1 of the diagram (Q-A 2:3.3 line 7).
export const PAGE_UNIT = 96 / 72

// WHY 40: the user accepted "40% opacity" for the highlighter in a diagram
// (Q-A 2:3.3 line 3). A PDF highlight is a little lighter, and it multiplies.
export const HAND_HIGHLIGHT_OPACITY = 40

// WHY this factor: the width that Excalidraw draws for a freedraw line with an
// even pressure of 0.55 is this many times its strokeWidth. Excalidraw gives
// perfect-freehand a size of 4.25 times the strokeWidth. The radius is the size
// times easeOutSine of (0.5 + 0.6 * 0.05), which is 0.739, and the width is twice
// the radius: 2 * 4.25 * 0.739 = 6.283. The check (check-editor-diagram-tools.mjs,
// step 4) measures the real line in WebKit and Chromium and fails when it drifts.
export const STROKE_FACTOR = 6.283

export type Pt = [number, number]

// The fields of an Excalidraw element that this code reads or writes. A scene
// element has more fields, and the code keeps them with a spread.
export interface SceneItem {
  id: string
  type: string
  x: number
  y: number
  width: number
  height: number
  angle: number
  strokeColor: string
  backgroundColor: string
  fillStyle: string
  strokeWidth: number
  strokeStyle: string
  roughness: number
  opacity: number
  groupIds: string[]
  frameId: string | null
  index: string | null
  roundness: { type: number } | null
  seed: number
  version: number
  versionNonce: number
  isDeleted: boolean
  boundElements: unknown[] | null
  updated: number
  link: string | null
  locked: boolean
  points?: Pt[]
  pressures?: number[]
  simulatePressure?: boolean
  lastCommittedPoint?: Pt | null
  [key: string]: unknown
}

// The look of a new line: the tool, the color and the pen width in page units.
export interface HandStyle {
  tool: InkTool
  color: string
  width: number
}

// The random parts of a new element. A test gives fixed values.
export interface Stamp {
  id: string
  seed: number
  nonce: number
  now: number
}

export function freshStamp(): Stamp {
  return { id: randomId(), seed: Math.floor(Math.random() * 2 ** 31), nonce: Math.floor(Math.random() * 2 ** 31), now: Date.now() }
}

// The width on the screen of a hand line at zoom 1, in scene units.
export function handWidth(width: number): number {
  return width * PAGE_UNIT
}

// The strokeWidth that makes a line of the pen width `width`.
export function strokeWidthFor(width: number): number {
  return Math.round((handWidth(width) / STROKE_FACTOR) * 1000) / 1000
}

// The width that a stored element shows, in scene units.
export function shownWidth(item: Pick<SceneItem, "strokeWidth">): number {
  return item.strokeWidth * STROKE_FACTOR
}

export function isHandLine(item: Pick<SceneItem, "type" | "isDeleted">): boolean {
  return item.type === "freedraw" && !item.isDeleted
}

function bounds(points: readonly Pt[]): { minX: number; minY: number; maxX: number; maxY: number } {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const [x, y] of points) {
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (y < minY) minY = y
    if (y > maxY) maxY = y
  }
  return { minX, minY, maxX, maxY }
}

// The points of a linear element (a hand line, a line or an arrow) in the
// scene, with the turn of the element applied. Excalidraw turns an element
// around the middle of the bounds of its points.
export function itemPoints(item: Pick<SceneItem, "x" | "y" | "angle" | "points">): FlatPoints {
  const points = item.points ?? []
  if (points.length === 0) return []
  const absolute = points.map(([px, py]): Pt => [item.x + px, item.y + py])
  if (!item.angle) return absolute.flatMap(([x, y]) => [x, y])
  const box = bounds(absolute)
  const cx = (box.minX + box.maxX) / 2
  const cy = (box.minY + box.maxY) / 2
  const cos = Math.cos(item.angle)
  const sin = Math.sin(item.angle)
  return absolute.flatMap(([x, y]) => [cx + (x - cx) * cos - (y - cy) * sin, cy + (x - cx) * sin + (y - cy) * cos])
}

function pairs(points: FlatPoints): Pt[] {
  const out: Pt[] = []
  for (let i = 0; i + 1 < points.length; i += 2) out.push([points[i] as number, points[i + 1] as number])
  return out
}

function base(stamp: Stamp, type: string, x: number, y: number): SceneItem {
  return {
    id: stamp.id,
    type,
    x,
    y,
    width: 0,
    height: 0,
    angle: 0,
    strokeColor: "#000000",
    backgroundColor: "transparent",
    fillStyle: "solid",
    strokeWidth: 1,
    strokeStyle: "solid",
    roughness: 0,
    opacity: 100,
    groupIds: [],
    frameId: null,
    index: null,
    roundness: null,
    seed: stamp.seed,
    version: 1,
    versionNonce: stamp.nonce,
    isDeleted: false,
    boundElements: null,
    updated: stamp.now,
    link: null,
    locked: false,
  }
}

// The common start of every element that the tools make. The caller sets the
// type, the box and the style.
export function newItem(stamp: Stamp, type: string, x: number, y: number): SceneItem {
  return base(stamp, type, x, y)
}

// A freedraw element from scene points. The element keeps its own style when
// `like` is given (the pieces of a part erase).
export function freedrawItem(points: FlatPoints, stamp: Stamp, style: { color: string; strokeWidth: number; opacity: number }, like?: Pick<SceneItem, "groupIds" | "frameId" | "simulatePressure" | "pressures">): SceneItem | null {
  const list = pairs(points)
  const first = list[0]
  if (!first) return null
  const relative = list.map(([x, y]): Pt => [x - first[0], y - first[1]])
  const box = bounds(relative)
  const item = base(stamp, "freedraw", first[0], first[1])
  item.width = box.maxX - box.minX
  item.height = box.maxY - box.minY
  item.strokeColor = style.color
  item.strokeWidth = style.strokeWidth
  item.opacity = style.opacity
  item.points = relative
  const simulate = like?.simulatePressure === true
  item.simulatePressure = simulate
  item.pressures = simulate ? [] : relative.map(() => constantPressure(like))
  item.lastCommittedPoint = relative[relative.length - 1] ?? null
  if (like) {
    item.groupIds = [...like.groupIds]
    item.frameId = like.frameId
  }
  return item
}

function constantPressure(like?: Pick<SceneItem, "pressures">): number {
  const first = like?.pressures?.[0]
  return typeof first === "number" && first > 0 ? first : EVEN_PRESSURE
}

// The element of a new stroke (Q-A 2:3.3 lines 2 and 3).
export function handItem(points: FlatPoints, style: HandStyle, stamp: Stamp): SceneItem | null {
  return freedrawItem(points, stamp, {
    color: style.color,
    strokeWidth: strokeWidthFor(style.width),
    opacity: style.tool === "highlighter" ? HAND_HIGHLIGHT_OPACITY : 100,
  })
}

// A copy of an element that a tool changed. The version grows, so Excalidraw
// and the other devices see the change.
export function touched(item: SceneItem, change: Partial<SceneItem>, stamp: Pick<Stamp, "nonce" | "now">): SceneItem {
  return { ...item, ...change, version: item.version + 1, versionNonce: stamp.nonce, updated: stamp.now }
}
