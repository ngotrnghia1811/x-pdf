import { MAX_CANVAS_PIXELS, type PageRect, type PageSize } from "./layout"

export interface DetailRect extends PageRect {
  pixelsPerUnit: number
  pixelWidth: number
  pixelHeight: number
}

// WHY 48 CSS pixels: a small pan exposes sharp pixels while the next render waits.
export function detailRect(page: PageSize, view: PageRect, scale: number, dpr: number): DetailRect | null {
  const margin = 48 / scale
  const x = Math.max(0, view.x - margin)
  const y = Math.max(0, view.y - margin)
  const right = Math.min(page.width, view.x + view.width + margin)
  const bottom = Math.min(page.height, view.y + view.height + margin)
  if (right <= x || bottom <= y) return null
  const width = right - x
  const height = bottom - y
  // WHY cap only for extreme screens: one detail canvas must obey Safari's limit too.
  const pixelsPerUnit = Math.min(scale * dpr, Math.sqrt(MAX_CANVAS_PIXELS / (width * height)) * 0.999)
  return { x, y, width, height, pixelsPerUnit, pixelWidth: Math.max(1, Math.floor(width * pixelsPerUnit)), pixelHeight: Math.max(1, Math.floor(height * pixelsPerUnit)) }
}
