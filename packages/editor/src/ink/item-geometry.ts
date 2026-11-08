import type { ItemFields } from "./item-store"
import { pointInLoop, SELECT_SHARE } from "./lasso-select"
import type { Box, Transform } from "./lasso-transform"
import { NOTE_UNITS, TEXT_BOX_MIN_WIDTH, TEXT_SIZE, type PageItem } from "./page-items"
import type { FlatPoints } from "./point-codec"
import { textHeight, wrapText, type TextLine } from "./text-layout"
import { isPicture } from "./picture-item"

// Where the items are, and how the lasso moves them. All values are in page
// units of the unrotated page. Pure code.

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

// WHY a cache: a page paints its text boxes after each change, and the lasso
// tests them on each move. The wrap of an unchanged text is made once.
const CACHE_LIMIT = 300
const lineCache = new Map<string, TextLine[]>()

export function textLines(item: Pick<PageItem, "text" | "size" | "w">): TextLine[] {
  const key = `${item.size}|${item.w}|${item.text}`
  const found = lineCache.get(key)
  if (found) return found
  const lines = wrapText(item.text, item.size, item.w)
  if (lineCache.size >= CACHE_LIMIT) lineCache.delete(lineCache.keys().next().value as string)
  lineCache.set(key, lines)
  return lines
}

// The words of a text highlight, one rectangle each.
export function highlightRects(item: Pick<PageItem, "boxes">): Rect[] {
  const rects: Rect[] = []
  for (let i = 0; i + 3 < item.boxes.length; i += 4) {
    rects.push({ x: item.boxes[i] as number, y: item.boxes[i + 1] as number, width: item.boxes[i + 2] as number, height: item.boxes[i + 3] as number })
  }
  return rects
}

// The box of an item. A comment counts as a square of NOTE_UNITS.
export function itemBox(item: PageItem): Box {
  if (isPicture(item)) return { minX: item.x, minY: item.y, maxX: item.x + item.w, maxY: item.y + item.h }
  if (item.kind === "note") return { minX: item.x, minY: item.y, maxX: item.x + NOTE_UNITS, maxY: item.y + NOTE_UNITS }
  if (item.kind === "text") return { minX: item.x, minY: item.y, maxX: item.x + item.w, maxY: item.y + textHeight(textLines(item).length, item.size) }
  const rects = highlightRects(item)
  if (rects.length === 0) return { minX: 0, minY: 0, maxX: 0, maxY: 0 }
  return {
    minX: Math.min(...rects.map((r) => r.x)),
    minY: Math.min(...rects.map((r) => r.y)),
    maxX: Math.max(...rects.map((r) => r.x + r.width)),
    maxY: Math.max(...rects.map((r) => r.y + r.height)),
  }
}

export function unionBox(a: Box | null, b: Box): Box {
  return a ? { minX: Math.min(a.minX, b.minX), minY: Math.min(a.minY, b.minY), maxX: Math.max(a.maxX, b.maxX), maxY: Math.max(a.maxY, b.maxY) } : b
}

// A tap on a text box or on a text highlight. `slop` widens the box, so a
// finger can hit a small box.
export function hitItem(item: PageItem, x: number, y: number, slop: number): boolean {
  if (item.kind === "hl") return highlightRects(item).some((r) => x >= r.x - slop && x <= r.x + r.width + slop && y >= r.y - slop && y <= r.y + r.height + slop)
  const box = itemBox(item)
  return x >= box.minX - slop && x <= box.maxX + slop && y >= box.minY - slop && y <= box.maxY + slop
}

// The items that the loop of the lasso selects:
// - a comment, when the middle of its icon lies inside,
// - a text box, when at least 3 of its 4 corners and its middle lie inside,
// - a text highlight, when more than half of its word boxes have their middle
//   inside (the same share as a stroke, SELECT_SHARE).
export function selectItems(items: readonly PageItem[], loop: FlatPoints): PageItem[] {
  if (loop.length < 6) return []
  return items.filter((item) => {
    if (item.kind === "hl") {
      const rects = highlightRects(item)
      if (rects.length === 0) return false
      const inside = rects.filter((r) => pointInLoop(loop, r.x + r.width / 2, r.y + r.height / 2)).length
      return inside / rects.length > SELECT_SHARE
    }
    const box = itemBox(item)
    if (item.kind === "note" || isPicture(item)) return pointInLoop(loop, (box.minX + box.maxX) / 2, (box.minY + box.maxY) / 2)
    const points = [
      [box.minX, box.minY],
      [box.maxX, box.minY],
      [box.maxX, box.maxY],
      [box.minX, box.maxY],
      [(box.minX + box.maxX) / 2, (box.minY + box.maxY) / 2],
    ] as const
    return points.filter(([px, py]) => pointInLoop(loop, px, py)).length >= 3
  })
}

export function clampTextSize(size: number): number {
  return Math.min(TEXT_SIZE.max, Math.max(TEXT_SIZE.min, size))
}

function move(value: number, anchor: number, t: Transform, delta: number): number {
  return anchor + (value - anchor) * t.scale + delta
}

// The new fields of an item after a move or a resize of the lasso. A resize
// scales the font size and the width together. The font size keeps its range:
// the width then follows the size that was reached.
export function transformedFields(item: PageItem, t: Transform): ItemFields {
  if (item.kind === "hl") {
    const boxes = item.boxes.slice()
    for (let i = 0; i + 3 < boxes.length; i += 4) {
      boxes[i] = move(boxes[i] as number, t.anchorX, t, t.dx)
      boxes[i + 1] = move(boxes[i + 1] as number, t.anchorY, t, t.dy)
      boxes[i + 2] = (boxes[i + 2] as number) * t.scale
      boxes[i + 3] = (boxes[i + 3] as number) * t.scale
    }
    return { boxes }
  }
  const x = move(item.x, t.anchorX, t, t.dx)
  const y = move(item.y, t.anchorY, t, t.dy)
  if (item.kind === "note") return { x, y }
  // WHY no size write for a move: a concurrent crop keeps its new dimensions.
  if (isPicture(item)) return t.scale === 1 ? { x, y } : { x, y, w: item.w * t.scale, h: item.h * t.scale }
  const size = clampTextSize(item.size * t.scale)
  const factor = size / item.size
  return { x, y, size, w: Math.max(TEXT_BOX_MIN_WIDTH, item.w * factor) }
}

// A copy of an item with the transform applied, for Duplicate.
export function transformedItem(item: PageItem, t: Transform): PageItem {
  return { ...item, ...transformedFields(item, t) } as PageItem
}
