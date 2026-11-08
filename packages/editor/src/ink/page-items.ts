import * as Y from "yjs"
import { cleanColor } from "../app/pins"
import type { StrokeItem } from "./stroke-model"
import { validCrop, type PictureItem } from "./picture-item"

// The items of a page that are not strokes (unit 3.1): text boxes, text
// highlights and comments. Pure code (the Yjs types only).
//
// WHY a Y.Map of items and not the stroke array: the strokes keep their
// format (StrokeItem v1). An item has fields that change (a move, a color)
// and a text that two devices can edit. Each item is a Y.Map under a random id
// in one top-level Y.Map of the page (ink/item-store.ts).

export type ItemKind = "text" | "hl" | "note" | "pic"

export interface PageItem {
  id: string
  kind: ItemKind
  // The time of creation. It sets the order of painting.
  t: number
  // Text box: the top left corner. Comment: the top left corner of the icon.
  x: number
  y: number
  // Text box: the width. The height follows from the wrap.
  w: number
  // Text box: the size of the font in page units (1 unit is 1/72 inch, so a
  // size in points).
  size: number
  // Text box and text highlight.
  color: string
  // Text box and comment: the text. Text highlight: the selected words.
  text: string
  // Text highlight: the boxes of the words, "x, y, width, height" in page units.
  boxes: number[]
}

// What one page shows: its strokes and its items.
export interface PageInk {
  strokes: readonly StrokeItem[]
  items: readonly PageItem[]
}

export const TEXT_SIZE = { min: 8, max: 48, step: 1, default: 14 } as const
// The width of a new text box, and the least width.
export const TEXT_BOX_WIDTH = 240
export const TEXT_BOX_MIN_WIDTH = 24
// The icon of a comment, in page units, for the Export and the lasso. On the
// screen the icon keeps one size in CSS pixels at every zoom.
export const NOTE_UNITS = 20

const KINDS: readonly string[] = ["text", "hl", "note", "pic"]

function number(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback
}

// One item from its Y.Map. A map with a wrong shape gives null, so a bad
// value from another device never breaks the page.
export function readItem(id: string, map: Y.Map<unknown>): PageItem | null {
  const kind = map.get("k")
  if (typeof kind !== "string" || !KINDS.includes(kind)) return null
  if (kind === "pic") {
    const sha256 = map.get("sha256")
    const crop = map.get("crop")
    const device = map.get("device")
    const values = ["x", "y", "w", "h", "naturalWidth", "naturalHeight", "t"].map((key) => map.get(key))
    if (typeof sha256 !== "string" || !/^[0-9a-f]{64}$/.test(sha256) || !validCrop(crop) || typeof device !== "string" || !values.every((v) => typeof v === "number" && Number.isFinite(v))) return null
    const [x, y, w, h, naturalWidth, naturalHeight, t] = values as number[]
    if (!(w! > 0 && h! > 0 && naturalWidth! > 0 && naturalHeight! > 0)) return null
    const item: PictureItem = { id, kind, sha256, crop: [...crop], device, x: x!, y: y!, w: w!, h: h!, naturalWidth: naturalWidth!, naturalHeight: naturalHeight!, t: t!, size: 0, color: "#000000", text: "", boxes: [] }
    return item
  }
  const boxes = map.get("b")
  const text = map.get("tx")
  const picked = map.get("h")
  return {
    id,
    kind: kind as ItemKind,
    t: number(map.get("t"), 0),
    x: number(map.get("x"), 0),
    y: number(map.get("y"), 0),
    w: number(map.get("w"), TEXT_BOX_WIDTH),
    size: number(map.get("s"), TEXT_SIZE.default),
    color: cleanColor(map.get("c")) ?? "#000000",
    text: text instanceof Y.Text ? text.toString() : typeof picked === "string" ? picked : "",
    boxes: Array.isArray(boxes) ? boxes.filter((v): v is number => typeof v === "number" && Number.isFinite(v)) : [],
  }
}

// The order of painting: the oldest item first.
export function byTime(a: PageItem, b: PageItem): number {
  return a.t - b.t || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
}
