// The place of the view in a column of pages, as a page and a spot in it. Pure code.
//
// WHY a page and a spot, not pixels: a change of the zoom or of the width moves every page. The
// page that the user looks at stays the same, so the view finds its place again from the page
// (Q-A 2:8.7 line 3).

export interface PageBox { y: number; height: number }

export interface PageAnchor {
  // The index of the page at the top of the view.
  index: number
  // How far the top of the view is into that page, from 0 to 1.
  offset: number
}

// The page at the top of the view and the spot in it. `top` is the scroll top.
export function anchorAt(pages: readonly PageBox[], top: number): PageAnchor | null {
  const index = Math.max(0, pages.findIndex((rect) => rect.y + rect.height > top))
  const rect = pages[index]
  if (!rect) return null
  return { index, offset: Math.min(1, Math.max(0, (top - rect.y) / rect.height)) }
}

// The scroll top that puts the anchor at the top of the view again. A spot of 0 shows the margin
// above the page too (`pageTop`).
export function topFor(pages: readonly PageBox[], anchor: PageAnchor, pageTop: (y: number) => number): number | null {
  const rect = pages[Math.min(anchor.index, pages.length - 1)]
  if (!rect) return null
  return anchor.offset > 0 ? rect.y + anchor.offset * rect.height : pageTop(rect.y)
}
