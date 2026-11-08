// When a page starts a render. Pure code.
//
// WHY apart from the column: the rule keeps a page that failed, or that
// renders now, from starting a new render at each scroll. A new render makes a
// new canvas, and a hung worker would pile up canvases.

// The text of the note on a page that did not render.
export const RETRY_NOTE = "Page did not load. Tap to try again."

export interface RenderState {
  zooming: boolean
  // The bytes of the PDF are not on this device yet.
  waiting: boolean
  // The last render failed. Only a tap or a new worker clears it.
  failed: boolean
  // The scale that the page needs now.
  wanted: number
  // The scale of the canvas that the page shows, or 0.
  shown: number
  // The scale of the render that runs now, or 0.
  rendering: number
}

const SAME = 1e-3

export function needsRender(state: RenderState): boolean {
  if (state.zooming || state.waiting || state.failed) return false
  if (Math.abs(state.wanted - state.shown) <= SAME) return false
  if (Math.abs(state.wanted - state.rendering) <= SAME) return false
  return true
}
