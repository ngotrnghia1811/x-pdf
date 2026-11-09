import { PAGE_MARGIN } from "./layout"

// The picture of the pages during a pinch. Pure code.
//
// WHY: a layout at each finger move costs too much on the iPad mini 5, and the
// zoom stutters (Q-A 18.6, Q-A 19.2 line 7). During the pinch the column
// scales its content as one picture with a CSS transform. When the fingers
// lift, the column lays out the pages once. This code finds the transform and
// the scroll position of that one layout, so the picture and the layout match
// and nothing jumps when the transform goes away.

// The layout when the pinch starts.
export interface PinchStart {
  // The zoom of that layout.
  zoom: number
  // The scale that fits the widest page to the view width (it does not change with the zoom).
  fit: number
  // The widest page, in page units.
  widest: number
  contentWidth: number
  contentHeight: number
  // The point of the content that the fingers hold, in CSS pixels of that layout.
  anchorX: number
  anchorY: number
}

export interface PinchView {
  width: number
  height: number
  // The scroll position when the pinch starts. It stays the same during the pinch.
  scrollLeft: number
  scrollTop: number
}

export interface PinchFrame {
  // The transform of the content: translate(tx, ty) scale(factor), origin at the top left.
  factor: number
  tx: number
  ty: number
  // The scroll position after the layout at the new zoom.
  scrollLeft: number
  scrollTop: number
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

// `holdX` and `holdY` are where the fingers are in the view, in CSS pixels
// from its top left corner. The anchor shows at that place.
export function pinchFrame(start: PinchStart, zoom: number, holdX: number, holdY: number, view: PinchView): PinchFrame {
  const factor = zoom / start.zoom
  // The pages stay centered in the content, so the content width follows the layout rule.
  const width = Math.max(view.width, (start.widest + 2 * PAGE_MARGIN) * start.fit * zoom)
  const height = factor * start.contentHeight
  const shiftX = (width - factor * start.contentWidth) / 2
  const scrollLeft = clamp(factor * start.anchorX + shiftX - holdX, 0, Math.max(0, width - view.width))
  const scrollTop = clamp(factor * start.anchorY - holdY, 0, Math.max(0, height - view.height))
  return { factor, tx: shiftX - scrollLeft + view.scrollLeft, ty: -scrollTop + view.scrollTop, scrollLeft, scrollTop }
}
