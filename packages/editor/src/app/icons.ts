// The icons of the page, as inline SVG. WHY inline: no icon library, and the
// icons work offline with no extra file. The paths use currentColor, so an
// icon takes the text color of its button.

const PATHS = {
  move: '<path d="M12 2v20M2 12h20M8 6l4-4 4 4M8 18l4 4 4-4M6 8l-4 4 4 4M18 8l4 4-4 4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
  export: '<path d="M12 15V3M8 7l4-4 4 4M5 13v7h14v-7" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
  picture: '<rect x="3" y="4" width="18" height="16" rx="2" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="8" cy="9" r="2" fill="currentColor"/><path d="M4 18l5-5 3 3 4-6 4 8" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>',
  // A folder with a tab, like the Files app.
  group: '<path d="M3 6.5A1.5 1.5 0 0 1 4.5 5h4.2l1.8 2h9A1.5 1.5 0 0 1 21 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z" fill="currentColor" opacity="0.85"/>',
  // A page with a folded corner.
  file: '<path d="M6 3h8l4 4v13a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M14 3v4h4" fill="none" stroke="currentColor" stroke-width="1.6"/>',
  lock: '<rect x="5" y="10.5" width="14" height="10" rx="2" fill="currentColor"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3" fill="none" stroke="currentColor" stroke-width="2"/>',
  unlock: '<rect x="5" y="10.5" width="14" height="10" rx="2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M8 10.5V7.5a4 4 0 0 1 7.6-1.7" fill="none" stroke="currentColor" stroke-width="1.8"/>',
  up: '<path d="M6 15l6-6 6 6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>',
  down: '<path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>',
  search: '<circle cx="10.5" cy="10.5" r="6" fill="none" stroke="currentColor" stroke-width="2"/><path d="M15 15l5 5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  // A window with a panel at the left.
  sidebar: '<rect x="3.5" y="4.5" width="17" height="15" rx="2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M9.5 4.5v15" stroke="currentColor" stroke-width="1.8"/><path d="M5.6 8.5h2M5.6 11h2M5.6 13.5h2" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>',
  // A ribbon. "bookmarked" is the same ribbon, filled.
  bookmark: '<path d="M7 4h10a1 1 0 0 1 1 1v15l-6-4-6 4V5a1 1 0 0 1 1-1z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>',
  bookmarked: '<path d="M7 4h10a1 1 0 0 1 1 1v15l-6-4-6 4V5a1 1 0 0 1 1-1z" fill="currentColor" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>',
  // Three dots, for a menu.
  more: '<circle cx="5.5" cy="12" r="1.9" fill="currentColor"/><circle cx="12" cy="12" r="1.9" fill="currentColor"/><circle cx="18.5" cy="12" r="1.9" fill="currentColor"/>',
  plus: '<path d="M12 5v14M5 12h14" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>',
  right: '<path d="M9 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>',
  close: '<path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>',
  // A gear with 8 teeth (a dashed thick ring), for Settings.
  cog: '<circle cx="12" cy="12" r="8.2" fill="none" stroke="currentColor" stroke-width="3" stroke-dasharray="3.22 3.22"/><circle cx="12" cy="12" r="6" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="2.2" fill="currentColor"/>',
  // The toolbar buttons (unit 1.6). Each one reads at 20 px on a 44 px button.
  // A chevron and a folder: back to the files.
  back: '<path d="M9 6l-5 6 5 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M12 9a1 1 0 0 1 1-1h2.6l1.2 1.5H20a1 1 0 0 1 1 1V17a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>',
  // A pencil.
  pen: '<path d="M4.5 19.5l.9-4 10.2-10.2a2.1 2.1 0 0 1 3 0l.1.1a2.1 2.1 0 0 1 0 3L8.5 18.6z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M13.5 7.5l3 3" stroke="currentColor" stroke-width="1.8"/>',
  // A marker with a wide tip and a stripe of color.
  highlighter: '<path d="M14.5 4l5.5 5.5-8 8-5.5-5.5z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M6.5 12l-2 6.5L11 17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M13 20.5h7" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" opacity="0.45"/>',
  // A block eraser.
  eraser: '<path d="M4 15.2l8.7-8.7a2 2 0 0 1 2.8 0l3.5 3.5a2 2 0 0 1 0 2.8L12.3 19.5H8.2a2 2 0 0 1-1.4-.6l-2.8-2.5a1.4 1.4 0 0 1 0-1.2z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M9.5 10.2l6.3 6.3" stroke="currentColor" stroke-width="1.8"/><path d="M12.5 19.5H20" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
  // The lasso: a dashed loop with a small tail.
  lasso: '<path d="M12 4.5c4.7 0 8 2.1 8 4.9s-3.3 4.9-8 4.9-8-2.1-8-4.9 3.3-4.9 8-4.9z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-dasharray="3.2 2.6"/><path d="M9.5 14c-.4 1.7-1.5 2.5-3 2.5s-1.8 1.5.2 2.5c1.2.6 3.8.4 4.6-1.4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
  // Select text: lines of text with a bar of color under one word and a caret.
  selectText: '<path d="M4 7h16M4 17h9" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><rect x="4" y="10" width="11" height="4.2" rx="1" fill="currentColor" opacity="0.4"/><path d="M17.5 11v5.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
  // A text box: a letter T.
  text: '<path d="M7.5 8V6.5h9V8M12 6.5v11M10 17.5h4" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>',
  // A comment: a note with a folded corner.
  comment: '<path d="M5 5.5h14v10.2l-4.2 4H5z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M14.8 19.7v-4h4.2M8.5 10h7M8.5 13h4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',

  // An eraser mode: a whole line, or a line with a gap.
  eraserWhole: '<path d="M3.5 15c3-8 5.5 5 8.5-2.5s5-3.5 8-6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M5 20l14-3" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" opacity="0.5"/>',
  eraserPart: '<path d="M3.5 15c1.6-4.3 3-4.6 4.4-3.6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M15.6 10.6c1.8-1.2 2.9-2.6 4.9-4.1" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M10.5 12.5l2.5-2" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-dasharray="0.1 3.4" opacity="0.8"/>',
  undo: '<path d="M9 5L4.5 9.5 9 14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M5 9.5h9.5a5 5 0 0 1 0 10H11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
  redo: '<path d="M15 5l4.5 4.5L15 14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M19 9.5H9.5a5 5 0 0 0 0 10H13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
  // Two bars with arrows between them: fit the width.
  // WHY: the floating toolbar Rotate button used the fit icon and looked like Fit width (unit 4.7 check by aki-main).
  rotate: '<path d="M19 12a7 7 0 1 1-2.05-4.95" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M19.5 3.5v4.5H15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
  fit: '<path d="M4 5v14M20 5v14" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M8 12h8M8 12l2.5-2.5M8 12l2.5 2.5M16 12l-2.5-2.5M16 12l-2.5 2.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
  // A paint palette.
  palette: '<path d="M12 3.5a8.5 8.5 0 1 0 0 17c1.3 0 1.9-.9 1.6-1.9-.4-1.2.4-2.2 1.6-2.2h1.6a3.7 3.7 0 0 0 3.7-3.7C20.5 7 16.7 3.5 12 3.5z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><circle cx="8" cy="11.5" r="1.3" fill="currentColor"/><circle cx="11.5" cy="7.7" r="1.3" fill="currentColor"/><circle cx="16" cy="9" r="1.3" fill="currentColor"/>',
  // A small dot and a big dot: the size of the line.
  size: '<circle cx="6.5" cy="16.5" r="2.5" fill="currentColor"/><circle cx="15.5" cy="9.5" r="5" fill="currentColor"/>',
  // A cloud: the sync status.
  sync: '<path d="M7.5 18.5a4.2 4.2 0 0 1-.7-8.3A5.7 5.7 0 0 1 17.6 9a4.8 4.8 0 0 1-.4 9.5z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>',
  // Two chevrons that close to the left, and the same chevrons that open.
  fold: '<path d="M11 6l-6 6 6 6M19 6l-6 6 6 6" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/>',
  unfold: '<path d="M5 6l6 6-6 6M13 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>',
  // Two arrows, one up and one down: the sort button of the file list (unit 4.13).
  sort: '<path d="M8 19V5M4.5 8.5L8 5l3.5 3.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M16 5v14M12.5 15.5L16 19l3.5-3.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
  // A speech bubble with an exclamation mark: the round button "Report a visual issue" (unit 4.11).
  report: '<path d="M5 4.5h14a1.5 1.5 0 0 1 1.5 1.5v9a1.5 1.5 0 0 1-1.5 1.5h-7l-4.5 3.5v-3.5H5A1.5 1.5 0 0 1 3.5 15V6A1.5 1.5 0 0 1 5 4.5z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M12 8v4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="12" cy="14.2" r="1.1" fill="currentColor"/>',
} as const

export type IconName = keyof typeof PATHS

export function icon(name: IconName, className = "icon"): HTMLElement {
  const span = document.createElement("span")
  span.className = className
  span.setAttribute("aria-hidden", "true")
  // WHY innerHTML: the text is one of the fixed strings above, never user text.
  span.innerHTML = `<svg viewBox="0 0 24 24" width="100%" height="100%">${PATHS[name]}</svg>`
  return span
}
