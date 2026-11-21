import type { IconName } from "./icons"
import type { Tool } from "./prefs"

// The buttons of the toolbar, the choice of which ones show (Settings, Toolbar)
// and the rule that says which parts of the bar show now. Pure: the unit tests
// run it with no page.

export type ToolbarButtonId =
  | "side-panel"
  | "files"
  | "pen"
  | "highlighter"
  | "eraser"
  | "lasso"
  | "select-text"
  | "text"
  | "comment"
  | "picture"
  | "undo"
  | "redo"
  | "fit"
  | "page-number"
  | "bookmark"
  | "search"
  | "export"
  | "color"
  | "size"
  | "lock"
  | "sync"
  | "settings"
  | "fold"
  | "hide"

export interface ToolbarButtonInfo {
  id: ToolbarButtonId
  name: string
  icon: IconName
  // Files and the cog always show, so the user can reach Settings.
  always: boolean
}

// The available buttons. toolbar-order.ts holds their places.
export const TOOLBAR_BUTTONS: readonly ToolbarButtonInfo[] = [
  { id: "side-panel", name: "Side panel", icon: "sidebar", always: false },
  { id: "files", name: "Files", icon: "back", always: true },
  { id: "pen", name: "Pen", icon: "pen", always: false },
  { id: "highlighter", name: "Highlighter", icon: "highlighter", always: false },
  { id: "eraser", name: "Eraser", icon: "eraser", always: false },
  { id: "lasso", name: "Lasso", icon: "lasso", always: false },
  { id: "select-text", name: "Select text", icon: "selectText", always: false },
  { id: "text", name: "Text box", icon: "text", always: false },
  { id: "comment", name: "Comment", icon: "comment", always: false },
  { id: "picture", name: "Picture", icon: "picture", always: false },
  { id: "undo", name: "Undo", icon: "undo", always: false },
  { id: "redo", name: "Redo", icon: "redo", always: false },
  { id: "fit", name: "Fit width", icon: "fit", always: false },
  { id: "page-number", name: "Page number", icon: "file", always: false },
  { id: "bookmark", name: "Bookmark", icon: "bookmark", always: false },
  { id: "search", name: "Search", icon: "search", always: false },
  { id: "export", name: "Export PDF", icon: "export", always: false },
  { id: "color", name: "Color and pinned colors", icon: "palette", always: false },
  { id: "size", name: "Size", icon: "size", always: false },
  { id: "lock", name: "Lock", icon: "lock", always: false },
  { id: "sync", name: "Sync status", icon: "sync", always: false },
  { id: "settings", name: "Settings", icon: "cog", always: true },
  { id: "fold", name: "Fold the toolbar", icon: "fold", always: false },
  { id: "hide", name: "Hide the toolbar", icon: "up", always: false },
]

const CAN_HIDE = new Set<string>(TOOLBAR_BUTTONS.filter((b) => !b.always).map((b) => b.id))

// The saved list of hidden buttons. An unknown id and a button that always
// shows are dropped.
export function parseHiddenButtons(saved: unknown): Set<ToolbarButtonId> {
  const hidden = new Set<ToolbarButtonId>()
  if (!Array.isArray(saved)) return hidden
  for (const id of saved) if (typeof id === "string" && CAN_HIDE.has(id)) hidden.add(id as ToolbarButtonId)
  return hidden
}

export function hiddenToSaved(hidden: ReadonlySet<ToolbarButtonId>): ToolbarButtonId[] {
  return TOOLBAR_BUTTONS.filter((b) => hidden.has(b.id)).map((b) => b.id)
}

// A new set with one button shown or hidden. A button that always shows stays.
export function withButton(hidden: ReadonlySet<ToolbarButtonId>, id: ToolbarButtonId, shown: boolean): Set<ToolbarButtonId> {
  const next = new Set(hidden)
  if (!CAN_HIDE.has(id) || shown) next.delete(id)
  else next.add(id)
  return next
}

// A part of the bar that no button of the list names.
export type BarPart = ToolbarButtonId | "pins" | "eraser-mode"

// "pdf" is a PDF page. "diagram" is the diagram view (unit 4.9).
export type BarContext = "pdf" | "diagram"

export interface BarState {
  hidden: ReadonlySet<ToolbarButtonId>
  locked: boolean
  folded: boolean
  tool: Tool
  // Leave it out for a PDF page.
  context?: BarContext
}

// WHY: these parts work only on a PDF page (Q-A 2:4.3 line 2). The diagram bar
// has its own Back button, and Excalidraw has its own text tool. Lock and Hide
// stay out to keep the diagram bar simple.
const PDF_ONLY: readonly ToolbarButtonId[] = ["side-panel", "files", "select-text", "text", "comment", "picture", "fit", "page-number", "bookmark", "search", "export", "lock", "hide"]

// The tools and the controls that change the drawing hide in Lock mode (Q-A 7.4).
const DRAWING: readonly ToolbarButtonId[] = ["pen", "highlighter", "eraser", "lasso", "select-text", "text", "comment", "picture", "undo", "redo", "color", "size"]

// The parts of the bar that show now. The folded bar keeps the current tool,
// its color, Undo and the button that unfolds (Q-A 13.4 line 1).
export function shownParts(state: BarState): Set<BarPart> {
  // WHY `always` here too: a caller must never lose the way to Settings.
  const shown = new Set<BarPart>(TOOLBAR_BUTTONS.filter((b) => b.always || !state.hidden.has(b.id)).map((b) => b.id))
  if (state.locked) for (const id of DRAWING) shown.delete(id)
  if (state.context === "diagram") for (const id of PDF_ONLY) shown.delete(id)
  if (state.tool === "eraser" || state.tool === "comment") shown.delete("color")
  // WHY: the select text tool takes its words from the PDF. It has a color
  // but no size. A comment has neither.
  if (state.tool === "select-text" || state.tool === "comment") shown.delete("size")
  // WHY: the lasso has no color and no width. The Color button of its own menu
  // recolors the selection.
  if (state.tool === "lasso") {
    shown.delete("color")
    shown.delete("size")
  }
  if (shown.has("color")) shown.add("pins")
  if (state.tool === "eraser" && shown.has("eraser")) shown.add("eraser-mode")
  if (state.folded) {
    const keep = new Set<BarPart>([state.tool, "color", "undo"])
    for (const part of [...shown]) if (!keep.has(part)) shown.delete(part)
    // WHY always: the folded bar must show the way back.
    shown.add("fold")
  }
  return shown
}
