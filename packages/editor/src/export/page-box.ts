// The visible box of a PDF page, like pdf.js reads it. Pure code.
//
// WHY the same rule as pdf.js: the ink sits in the space of the pdf.js
// viewport (stroke-model.ts). The export must put it back at the same place
// of the page, so it must read the page box in the same way.

export interface Box {
  x0: number
  y0: number
  x1: number
  y1: number
}

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

function toBox(rect: Rect): Box {
  return { x0: Math.min(rect.x, rect.x + rect.width), y0: Math.min(rect.y, rect.y + rect.height), x1: Math.max(rect.x, rect.x + rect.width), y1: Math.max(rect.y, rect.y + rect.height) }
}

// The crop box cut by the media box. Without a usable cut, the media box.
export function visibleBox(media: Rect, crop: Rect): Box {
  const m = toBox(media)
  const c = toBox(crop)
  const box = { x0: Math.max(m.x0, c.x0), y0: Math.max(m.y0, c.y0), x1: Math.min(m.x1, c.x1), y1: Math.min(m.y1, c.y1) }
  return box.x1 - box.x0 > 0 && box.y1 - box.y0 > 0 ? box : m
}

// The /Rotate value of a page. pdf.js ignores a value that is not a multiple
// of 90.
export function pageRotate(angle: number): number {
  const a = ((Math.round(angle) % 360) + 360) % 360
  return a % 90 === 0 ? a : 0
}

// The scale from PDF units to page units. It is 1, except with a /UserUnit.
// `pageWidth` is the width of the unrotated page in page units.
export function pageScale(box: Box, rotate: number, pageWidth: number): number {
  const side = rotate === 90 || rotate === 270 ? box.y1 - box.y0 : box.x1 - box.x0
  const scale = side > 0 ? pageWidth / side : 1
  return Number.isFinite(scale) && scale > 0 ? scale : 1
}
