// The page layout of the PDF view. Pure code.
//
// The pages sit in one column. Sizes are in page units (the size of the page
// in pdf.js at scale 1). The view scale turns page units into CSS pixels.
//
// WHY the gap and the margin scale with the view: a zoom around a point then
// multiplies every position by the same number, and the point stays put.

export const PAGE_GAP = 12
export const PAGE_MARGIN = 12
export const MIN_ZOOM = 0.5
export const MAX_ZOOM = 4
// The canvas limit of iOS Safari, in pixels.
export const MAX_CANVAS_PIXELS = 16_777_216

export interface PageSize {
  width: number
  height: number
}

export interface PageRect {
  x: number
  y: number
  width: number
  height: number
}

export interface Layout {
  scale: number // CSS pixels per page unit
  contentWidth: number
  contentHeight: number
  pages: PageRect[] // in CSS pixels, in the scroll content
}

// The scale at which the widest page fills the width of the view.
export function fitWidthScale(pages: PageSize[], viewWidth: number): number {
  const widest = Math.max(1, ...pages.map((p) => p.width))
  return Math.max(0.05, viewWidth / (widest + 2 * PAGE_MARGIN))
}

export function clampZoom(zoom: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom))
}

export function layoutPages(pages: PageSize[], scale: number, viewWidth: number): Layout {
  const widest = Math.max(1, ...pages.map((p) => p.width))
  const contentWidth = Math.max(viewWidth, (widest + 2 * PAGE_MARGIN) * scale)
  const rects: PageRect[] = []
  let y = PAGE_MARGIN * scale
  for (const page of pages) {
    const width = page.width * scale
    const height = page.height * scale
    rects.push({ x: (contentWidth - width) / 2, y, width, height })
    y += height + PAGE_GAP * scale
  }
  return { scale, contentWidth, contentHeight: y - PAGE_GAP * scale + PAGE_MARGIN * scale, pages: rects }
}

// The indexes of the pages that touch the band from top to bottom (CSS pixels
// in the scroll content).
export function pagesInView(layout: Layout, top: number, bottom: number): number[] {
  const visible: number[] = []
  layout.pages.forEach((rect, index) => {
    if (rect.y + rect.height >= top && rect.y <= bottom) visible.push(index)
  })
  return visible
}

// The same, plus one page before and one after.
export function pagesToRender(layout: Layout, top: number, bottom: number): number[] {
  const visible = pagesInView(layout, top, bottom)
  if (visible.length === 0) return []
  const first = Math.max(0, (visible[0] as number) - 1)
  const last = Math.min(layout.pages.length - 1, (visible[visible.length - 1] as number) + 1)
  const result: number[] = []
  for (let i = first; i <= last; i++) result.push(i)
  return result
}

// The device pixels per page unit for a page canvas. It lowers the scale when
// the canvas would pass the iOS limit.
export function canvasScale(page: PageSize, cssScale: number, devicePixelRatio: number): number {
  const wanted = cssScale * devicePixelRatio
  const pixels = page.width * wanted * page.height * wanted
  if (pixels <= MAX_CANVAS_PIXELS) return wanted
  return Math.sqrt(MAX_CANVAS_PIXELS / (page.width * page.height)) * 0.999
}

// The index of the page at a point of the scroll content, or the nearest page.
export function pageAt(layout: Layout, x: number, y: number): number {
  let best = 0
  let bestDistance = Infinity
  layout.pages.forEach((rect, index) => {
    const dx = x < rect.x ? rect.x - x : x > rect.x + rect.width ? x - rect.x - rect.width : 0
    const dy = y < rect.y ? rect.y - y : y > rect.y + rect.height ? y - rect.y - rect.height : 0
    const distance = Math.hypot(dx, dy)
    if (distance < bestDistance) {
      best = index
      bestDistance = distance
    }
  })
  return best
}
