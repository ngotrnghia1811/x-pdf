import { parseSortChoice, type SortChoice } from "../library/list-sort"
import { parseRecent } from "../list/recent"
import { parseFloatingPrefs, type FloatingPrefs } from "./floating-prefs"
import type { PanelSide } from "./panel-width"
import { parseToolbarOrder, type ToolbarOrder } from "./toolbar-order"
import { cleanColor, START_PINS } from "./pins"
import { clampSize, type SizedTool } from "./sizes"
import { parseTheme, type ThemeChoice } from "./themes"
import { hiddenToSaved, parseHiddenButtons, type ToolbarButtonId } from "./toolbar-buttons"
import { clampUiScale } from "./ui-scale"
import { randomId, type InkTool } from "../ink/stroke-model"

// The small values that stay on this device only, in localStorage.

export type Tool = InkTool | "eraser" | "lasso" | "text" | "select-text" | "comment"
const TOOLS: readonly Tool[] = ["pen", "highlighter", "eraser", "lasso", "text", "select-text", "comment"]
export type EraserMode = "whole" | "part"

export interface ToolPick {
  color: string
  width: number
}

export interface ToolPrefs {
  tool: Tool
  eraserMode: EraserMode
  pen: ToolPick
  highlighter: ToolPick
  // The text tool: the color of a new text box and its font size (the width).
  text: ToolPick
  // The select text tool: the color of its text highlights. The width is not used.
  selectText: ToolPick
  eraserSize: number // radius in CSS pixels
}

export interface ViewPrefs {
  page: number // index of the page at the top of the view
  offset: number // the part of that page above the top of the view, 0 to 1
  zoom: number // 1 is fit width
}

const DEVICE_KEY = "x-pdf.device"
const TOOLS_KEY = "x-pdf.tools"
const OPEN_GROUPS_KEY = "x-pdf.open-groups"
const VIEW_STATE_KEY = "x-pdf.view-state"
const UI_SCALE_KEY = "x-pdf.ui-scale"
const HIDDEN_BUTTONS_KEY = "x-pdf.toolbar-hidden"
const THEME_KEY = "x-pdf.theme"
const RECENT_KEY = "x-pdf.recent"
const RECENT_FOLDED_KEY = "x-pdf.recent-folded"
const SEARCH_MODE_KEY = "x-pdf.search-mode"
const LIST_SORT_KEY = "x-pdf.list-sort"
const LIST_SEARCH_MODE_KEY = "x-pdf.list-search-mode"
const SCRIBBLE_ERASE_KEY = "x-pdf.scribble-erase"
const viewKey = (fileId: string): string => `x-pdf.view.${fileId}`

function readJson(key: string): unknown {
  try {
    const text = localStorage.getItem(key)
    return text === null ? null : (JSON.parse(text) as unknown)
  } catch {
    return null
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // A full or blocked localStorage loses only a preference.
  }
}

// WHY random and kept: unit 1.2 tells the strokes of each device apart by it.
export function deviceId(): string {
  let id = localStorage.getItem(DEVICE_KEY)
  if (!id) {
    id = randomId()
    localStorage.setItem(DEVICE_KEY, id)
  }
  return id
}

// WHY any clean color: the picker gives any color (Q-A 13.4 line 4), so the
// saved color is no longer one of the start colors.
function pick(tool: SizedTool, value: unknown, fallback: string): ToolPick {
  const v = value as Partial<ToolPick> | null
  return { color: cleanColor(v?.color) ?? fallback, width: clampSize(tool, v?.width) }
}

// The tool state of the toolbar. Pure: it takes the saved value, so the unit
// tests run it without localStorage.
export function parseToolPrefs(saved: unknown): ToolPrefs {
  const s = saved as Partial<ToolPrefs> | null
  return {
    tool: s?.tool && TOOLS.includes(s.tool) ? s.tool : "pen",
    eraserMode: s?.eraserMode === "part" ? "part" : "whole",
    pen: pick("pen", s?.pen, START_PINS.pen[0] as string),
    highlighter: pick("highlighter", s?.highlighter, START_PINS.highlighter[0] as string),
    text: pick("text", s?.text, START_PINS.pen[0] as string),
    selectText: pick("highlighter", s?.selectText, START_PINS.highlighter[0] as string),
    eraserSize: clampSize("eraser", s?.eraserSize),
  }
}

export function loadToolPrefs(): ToolPrefs {
  return parseToolPrefs(readJson(TOOLS_KEY))
}

export function saveToolPrefs(prefs: ToolPrefs): void {
  writeJson(TOOLS_KEY, prefs)
}

// Lock, the hidden toolbar (Q-A 7.4 lines 2 and 3) and the two panels
// (Q-A 10.3 line 1, Q-A 10.4). One state for every PDF on this device. Not
// synced. The panels are a view state, not a setting.
export interface ViewState {
  locked: boolean
  toolbarHidden: boolean
  // The small bar: the current tool, its color, Undo and the unfold button
  // (Q-A 13.4 line 1).
  toolbarFolded: boolean
  // The side panel at the left: Pages, Contents, Bookmarks.
  sidePanel: boolean
  // The tool panel at the right: Search.
  toolPanel: boolean
}

export function loadViewState(): ViewState {
  const v = readJson(VIEW_STATE_KEY) as Partial<ViewState> | null
  return {
    locked: v?.locked === true,
    toolbarHidden: v?.toolbarHidden === true,
    toolbarFolded: v?.toolbarFolded === true,
    sidePanel: v?.sidePanel === true,
    toolPanel: v?.toolPanel === true,
  }
}

export function saveViewState(state: ViewState): void {
  writeJson(VIEW_STATE_KEY, state)
}

// The theme of Settings, Display (Q-A 13.4 line 5). Per device.
export function loadTheme(): ThemeChoice {
  return parseTheme(readJson(THEME_KEY))
}

export function saveTheme(choice: ThemeChoice): void {
  writeJson(THEME_KEY, choice)
}

// The buttons that Settings, Toolbar hides (Q-A 13.4 line 3). Per device.
export function loadHiddenButtons(): Set<ToolbarButtonId> {
  return parseHiddenButtons(readJson(HIDDEN_BUTTONS_KEY))
}

export function saveHiddenButtons(hidden: ReadonlySet<ToolbarButtonId>): void {
  writeJson(HIDDEN_BUTTONS_KEY, hiddenToSaved(hidden))
}

// The UI scale of Settings, Display (Q-A 7.4 line 4).
export function loadUiScale(): number {
  return clampUiScale(readJson(UI_SCALE_KEY))
}

export function saveUiScale(scale: number): void {
  writeJson(UI_SCALE_KEY, clampUiScale(scale))
}

export function loadViewPrefs(fileId: string): ViewPrefs | null {
  const v = readJson(viewKey(fileId)) as Partial<ViewPrefs> | null
  if (!v || typeof v.page !== "number" || typeof v.offset !== "number" || typeof v.zoom !== "number") return null
  return { page: v.page, offset: v.offset, zoom: v.zoom }
}

export function saveViewPrefs(fileId: string, prefs: ViewPrefs): void {
  writeJson(viewKey(fileId), prefs)
}

export function forgetViewPrefs(fileId: string): void {
  try {
    localStorage.removeItem(viewKey(fileId))
  } catch {
    // Nothing to do.
  }
}

// The Recent part of the file list (Q-A 18.4): the ids of the last PDFs that
// this device opened, newest first, and whether the part is folded. Per
// device, not synced (Q-A 17.6).
export function loadRecent(): string[] {
  return parseRecent(readJson(RECENT_KEY))
}

export function saveRecent(ids: readonly string[]): void {
  writeJson(RECENT_KEY, ids)
}

export function loadRecentFolded(): boolean {
  return readJson(RECENT_FOLDED_KEY) === true
}

export function saveRecentFolded(folded: boolean): void {
  writeJson(RECENT_FOLDED_KEY, folded)
}

// The Diagrams part of the file list (unit 4.8). Per device, not synced.
// "Folded" is the fold button of the whole part. "Flips" holds the ids of the
// folders that the user changed from their first state (Mac open, project closed).
export function loadDiagramsFolded(): boolean {
  return readJson("x-pdf.diagrams-folded") === true
}

export function saveDiagramsFolded(folded: boolean): void {
  writeJson("x-pdf.diagrams-folded", folded)
}

export function loadDiagramFlips(): Set<string> {
  const value = readJson("x-pdf.diagram-flips")
  return new Set(Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : [])
}

export function saveDiagramFlips(ids: Set<string>): void {
  writeJson("x-pdf.diagram-flips", [...ids])
}

// The Figures part of the file list (unit 4.14). Per device, not synced. "Folded" is the fold button
// of the whole part. "Flips" holds the ids of the folders that the user changed from their first
// state (open).
export function loadFiguresFolded(): boolean {
  return readJson("x-pdf.figures-folded") === true
}

export function saveFiguresFolded(folded: boolean): void {
  writeJson("x-pdf.figures-folded", folded)
}

export function loadFigureFlips(): Set<string> {
  const value = readJson("x-pdf.figure-flips")
  return new Set(Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : [])
}

export function saveFigureFlips(ids: Set<string>): void {
  writeJson("x-pdf.figure-flips", [...ids])
}

// The search switch of the tool panel (Q-A 19.2 line 4): the text of the PDF
// or the notes of the user. Per device, not synced.
export type SearchMode = "pdf" | "notes"

export function parseSearchMode(value: unknown): SearchMode {
  return value === "notes" ? "notes" : "pdf"
}

export function loadSearchMode(): SearchMode {
  return parseSearchMode(readJson(SEARCH_MODE_KEY))
}

export function saveSearchMode(mode: SearchMode): void {
  writeJson(SEARCH_MODE_KEY, mode)
}

// The sort kind of the file list and its reverse flag (unit 4.13, Q-A 2:17.3 line 3). Per device,
// not synced. WHY: the Mac and the iPad can sort differently. The custom order itself is in Yjs.
export function loadListSort(): SortChoice {
  return parseSortChoice(readJson(LIST_SORT_KEY))
}

export function saveListSort(choice: SortChoice): void {
  writeJson(LIST_SORT_KEY, choice)
}

// The switch under the search box of the file list (unit 4.13, Q-A 2:18.2 line 1): the names of
// the PDFs or the text inside them. Per device, not synced. The default is the name search.
export type ListSearchMode = "names" | "content"

export function parseListSearchMode(value: unknown): ListSearchMode {
  return value === "content" ? "content" : "names"
}

export function loadListSearchMode(): ListSearchMode {
  return parseListSearchMode(readJson(LIST_SEARCH_MODE_KEY))
}

export function saveListSearchMode(mode: ListSearchMode): void {
  writeJson(LIST_SEARCH_MODE_KEY, mode)
}

// The "Scribble to erase" switch of Settings (Q-A 24.3 line 7). On unless the
// user turned it off on this device. Per device, not synced.
export function parseScribbleErase(value: unknown): boolean {
  return value !== false
}

export function loadScribbleErase(): boolean {
  return parseScribbleErase(readJson(SCRIBBLE_ERASE_KEY))
}

export function saveScribbleErase(on: boolean): void {
  writeJson(SCRIBBLE_ERASE_KEY, on)
}

export function loadPanelWidth(side: PanelSide): number | null {
  const value = readJson(`x-pdf.panel-width.${side}`)
  return typeof value === "number" && Number.isFinite(value) ? value : null
}

export function savePanelWidth(side: PanelSide, width: number | null): void {
  writeJson(`x-pdf.panel-width.${side}`, width)
}

export function loadToolbarOrder(): ToolbarOrder { return parseToolbarOrder(readJson("x-pdf.toolbar-order")) }
export function saveToolbarOrder(order: ToolbarOrder): void { writeJson("x-pdf.toolbar-order", order) }
export function loadFloatingPrefs(): FloatingPrefs { return parseFloatingPrefs(readJson("x-pdf.floating-toolbar")) }
export function saveFloatingPrefs(prefs: FloatingPrefs): void { writeJson("x-pdf.floating-toolbar", prefs) }

export function loadOpenGroups(): Set<string> {
  const v = readJson(OPEN_GROUPS_KEY)
  return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [])
}

export function saveOpenGroups(ids: Set<string>): void {
  writeJson(OPEN_GROUPS_KEY, [...ids])
}
