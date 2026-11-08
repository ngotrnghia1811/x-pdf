import type { ItemRange, TextItemLite } from "./page-text"

// The yellow marks of a match, as boxes in the page as shown. Pure code.
//
// WHY the matrix of the viewport: it turns PDF space into the page as shown,
// with the rotation of the PDF and the rotation that the user set. The marks
// then follow a rotated page with no extra code.
//
// The box of a part of an item is an estimate. With `measure`, the part takes
// its share of the item width from a font measure. Without it, the characters
// of the item have the same width.

export interface MarkRect {
  x: number
  y: number
  width: number
  height: number
}

type Matrix = readonly number[]

// The same product as Util.transform of pdf.js.
function multiply(m1: Matrix, m2: Matrix): number[] {
  const [a1, b1, c1, d1, e1, f1] = m1 as [number, number, number, number, number, number]
  const [a2, b2, c2, d2, e2, f2] = m2 as [number, number, number, number, number, number]
  return [a1 * a2 + c1 * b2, b1 * a2 + d1 * b2, a1 * c2 + c1 * d2, b1 * c2 + d1 * d2, a1 * e2 + c1 * f2 + e1, b1 * e2 + d1 * f2 + f1]
}

// `viewTransform` is the transform of the pdf.js viewport at scale 1.
// The share of the item width before `index`, from 0 to 1.
function share(str: string, index: number, measure?: (text: string) => number): number {
  if (index <= 0) return 0
  if (index >= str.length) return 1
  const total = measure ? measure(str) : 0
  if (!measure || !(total > 0)) return index / str.length
  return Math.min(1, Math.max(0, measure(str.slice(0, index)) / total))
}

export function matchRects(items: readonly TextItemLite[], ranges: readonly ItemRange[], viewTransform: Matrix, measure?: (text: string) => number): MarkRect[] {
  const rects: MarkRect[] = []
  for (const range of ranges) {
    const item = items[range.item]
    if (!item || item.str.length === 0 || item.transform.length < 6) continue
    const tx = multiply(viewTransform, item.transform) as [number, number, number, number, number, number]
    const along = Math.hypot(tx[0], tx[1])
    if (along === 0) continue
    // The direction of the text, and the vector from the baseline to the top.
    const ux = tx[0] / along
    const uy = tx[1] / along
    const vx = tx[2]
    const vy = tx[3]
    const f0 = share(item.str, range.from, measure)
    const f1 = share(item.str, range.to, measure)
    const scale = Math.hypot(viewTransform[0] ?? 1, viewTransform[1] ?? 0)
    const x0 = tx[4] + ux * item.width * scale * f0
    const y0 = tx[5] + uy * item.width * scale * f0
    const x1 = tx[4] + ux * item.width * scale * f1
    const y1 = tx[5] + uy * item.width * scale * f1
    // WHY 20 % below the baseline: the box then covers the descenders.
    const xs = [x0, x1, x0 + vx, x1 + vx, x0 - 0.2 * vx, x1 - 0.2 * vx]
    const ys = [y0, y1, y0 + vy, y1 + vy, y0 - 0.2 * vy, y1 - 0.2 * vy]
    const minX = Math.min(...xs)
    const minY = Math.min(...ys)
    rects.push({ x: minX, y: minY, width: Math.max(...xs) - minX, height: Math.max(...ys) - minY })
  }
  return rects
}
