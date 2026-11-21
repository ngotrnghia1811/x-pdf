// The two bars at the top of the diagram view must never cover each other
// (Q-A 2:4.3 line 3). The top bar of x-pdf sits above the stage, so it never
// covers Excalidraw. The floating toolbar lies over the stage, so the Excalidraw
// bar moves down when the floating toolbar reaches it. Pure code.

export interface Rect {
  left: number
  top: number
  right: number
  bottom: number
}

// The gap between the two bars, in pixels.
export const BAR_GAP = 8

function overlapsAcross(a: Rect, b: Rect): boolean {
  return a.left < b.right && a.right > b.left
}

// How far the Excalidraw bar must move down. `bar` is the Excalidraw bar where
// it sits with no move. `cover` is the floating toolbar, or null when it is off.
export function barShift(bar: Rect, cover: Rect | null): number {
  if (!cover || !overlapsAcross(bar, cover)) return 0
  // The floating toolbar lies fully below the bar: nothing to move.
  if (cover.top >= bar.bottom) return 0
  // The floating toolbar lies fully above the bar: nothing to move.
  if (cover.bottom <= bar.top) return 0
  return Math.max(0, Math.ceil(cover.bottom + BAR_GAP - bar.top))
}

export function rectsOverlap(a: Rect, b: Rect): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top
}
