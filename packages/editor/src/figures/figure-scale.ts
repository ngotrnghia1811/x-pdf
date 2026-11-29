// The pen scale of a figure (unit 4.14 follow-up, Q-A 3:5.3 "Scale by figure width").
//
// WHY: the sizes of the pen, the highlighter and the text are in page units. A figure has
// one page unit for one PNG pixel, so the default pen of 2 units is a hairline on a
// 2560 pixel picture. The eraser needs no scale: its radius is in screen pixels.
//
// The rule: the size on the page is the size that the user picks times (page width / 1000).
// A PDF keeps its sizes. The slider and the saved settings keep the picked size.
// A stroke keeps the width that it had when it was drawn, so a later change of the
// picture does not change old ink.

export const FIGURE_SCALE_UNIT = 1000

// The factor for a page of this width in page units. A missing or bad width gives 1.
export function figureScale(pageWidth: number | null | undefined): number {
  return typeof pageWidth === "number" && Number.isFinite(pageWidth) && pageWidth > 0 ? pageWidth / FIGURE_SCALE_UNIT : 1
}
