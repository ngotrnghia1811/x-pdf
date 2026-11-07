// The UI scale of Settings, Display (Q-A 6.3 "UI scale should be one",
// Q-A 7.4 line 4): 80% to 150% in steps of 10%.
//
// WHY the root font size: every size of style.css is in rem, so one value
// scales the toolbar, the list, the dialogs and the menus. The pages of a PDF
// get their sizes in px from the PDF view, so the PDF zoom stays as it is.
// A CSS zoom would also work in Safari and Electron, but it changes the
// coordinates of the pointer events that the PDF view and the menus use.

export const UI_SCALE_MIN = 0.8
export const UI_SCALE_MAX = 1.5
export const UI_SCALE_STEP = 0.1
export const BASE_FONT_PX = 16

export function clampUiScale(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 1
  const stepped = Math.round(value / UI_SCALE_STEP) / 10
  return Math.min(UI_SCALE_MAX, Math.max(UI_SCALE_MIN, stepped))
}

// "100%"
export function uiScaleText(scale: number): string {
  return `${Math.round(scale * 100)}%`
}

export function applyUiScale(scale: number): void {
  document.documentElement.style.fontSize = `${BASE_FONT_PX * clampUiScale(scale)}px`
}
