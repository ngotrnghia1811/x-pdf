import { HIGHLIGHTER_COLORS, PEN_COLORS } from "./presets"
import { clampSize } from "./sizes"
import { clampUiScale } from "./ui-scale"
import { randomId, type InkTool } from "../ink/stroke-model"

// The small values that stay on this device only, in localStorage.

export type Tool = InkTool | "eraser"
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

function pick(tool: InkTool, value: unknown, colors: { color: string }[]): ToolPick {
  const v = value as Partial<ToolPick> | null
  const color = colors.some((c) => c.color === v?.color) ? (v?.color as string) : (colors[0] as { color: string }).color
  return { color, width: clampSize(tool, v?.width) }
}

// The tool state of the toolbar. Pure: it takes the saved value, so the unit
// tests run it without localStorage.
export function parseToolPrefs(saved: unknown): ToolPrefs {
  const s = saved as Partial<ToolPrefs> | null
  return {
    tool: s?.tool === "highlighter" || s?.tool === "eraser" ? s.tool : "pen",
    eraserMode: s?.eraserMode === "part" ? "part" : "whole",
    pen: pick("pen", s?.pen, PEN_COLORS),
    highlighter: pick("highlighter", s?.highlighter, HIGHLIGHTER_COLORS),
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
  // The side panel at the left: Pages, Contents, Bookmarks.
  sidePanel: boolean
  // The tool panel at the right: Search.
  toolPanel: boolean
}

export function loadViewState(): ViewState {
  const v = readJson(VIEW_STATE_KEY) as Partial<ViewState> | null
  return { locked: v?.locked === true, toolbarHidden: v?.toolbarHidden === true, sidePanel: v?.sidePanel === true, toolPanel: v?.toolPanel === true }
}

export function saveViewState(state: ViewState): void {
  writeJson(VIEW_STATE_KEY, state)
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

export function loadOpenGroups(): Set<string> {
  const v = readJson(OPEN_GROUPS_KEY)
  return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [])
}

export function saveOpenGroups(ids: Set<string>): void {
  writeJson(OPEN_GROUPS_KEY, [...ids])
}
