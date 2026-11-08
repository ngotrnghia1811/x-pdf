// Counts the pixels of the canvases that the page keeps, and decides which
// pages may keep canvases. Pure code except for the one shared counter.
//
// WHY: Safari on an iPad limits the memory of all canvases of a page together.
// When the total passes the limit, new canvases come out blank and a render
// fails. A page keeps one pdf canvas and one ink canvas, and the column also
// keeps the pages before and after the view. At a high zoom that adds up.
// The budget keeps the visible pages first and drops the neighbors.

// 64 million pixels are 256 MB at 4 bytes a pixel.
export const TOUCH_BUDGET_PIXELS = 64_000_000
export const DESKTOP_BUDGET_PIXELS = 400_000_000

export class CanvasBudget {
  private readonly owners = new Map<string, number>()

  constructor(readonly limit: number) {}

  // Sets the pixels that `owner` keeps. 0 removes the owner.
  set(owner: string, pixels: number): void {
    if (pixels > 0) this.owners.set(owner, pixels)
    else this.owners.delete(owner)
  }

  total(): number {
    let sum = 0
    for (const pixels of this.owners.values()) sum += pixels
    return sum
  }

  // The pixels of the owners whose name does not start with `prefix`.
  totalOutside(prefix: string): number {
    let sum = 0
    for (const [owner, pixels] of this.owners) if (!owner.startsWith(prefix)) sum += pixels
    return sum
  }

  count(): number {
    return this.owners.size
  }
}

export interface PageCandidate {
  index: number
  // True when the page touches the view. A page before or after is not visible.
  visible: boolean
  // The pixels that the page keeps when it renders: the pdf canvas and the ink canvas.
  cost: number
}

// The pages that may keep canvases. Visible pages always render, also when
// they pass the limit alone. A neighbor renders only while the total stays
// under the limit. `fixed` is the pixels of everything that is not a page.
export function chooseWithinBudget(candidates: readonly PageCandidate[], fixed: number, limit: number): Set<number> {
  const chosen = new Set<number>()
  let sum = fixed
  for (const page of candidates) {
    if (!page.visible) continue
    chosen.add(page.index)
    sum += page.cost
  }
  for (const page of candidates) {
    if (page.visible) continue
    if (sum + page.cost > limit) continue
    chosen.add(page.index)
    sum += page.cost
  }
  return chosen
}

function isTouchDevice(): boolean {
  return typeof navigator !== "undefined" && navigator.maxTouchPoints > 0
}

export const canvasBudget = new CanvasBudget(isTouchDevice() ? TOUCH_BUDGET_PIXELS : DESKTOP_BUDGET_PIXELS)
