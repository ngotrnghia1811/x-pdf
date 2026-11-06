import { HIGHLIGHTER_COLORS, PEN_COLORS, WIDTHS } from "./presets"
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
}

export interface ViewPrefs {
  page: number // index of the page at the top of the view
  offset: number // the part of that page above the top of the view, 0 to 1
  zoom: number // 1 is fit width
}

const DEVICE_KEY = "x-pdf.device"
const TOOLS_KEY = "x-pdf.tools"
const OPEN_GROUPS_KEY = "x-pdf.open-groups"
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

function pick(value: unknown, colors: { color: string }[], widths: number[], fallback: ToolPick): ToolPick {
  const v = value as Partial<ToolPick> | null
  if (!v || !colors.some((c) => c.color === v.color) || !widths.includes(v.width as number)) return fallback
  return { color: v.color as string, width: v.width as number }
}

export function loadToolPrefs(): ToolPrefs {
  const saved = readJson(TOOLS_KEY) as Partial<ToolPrefs> | null
  return {
    tool: saved?.tool === "highlighter" || saved?.tool === "eraser" ? saved.tool : "pen",
    eraserMode: saved?.eraserMode === "part" ? "part" : "whole",
    pen: pick(saved?.pen, PEN_COLORS, WIDTHS.pen, { color: (PEN_COLORS[0] as { color: string }).color, width: WIDTHS.pen[1] }),
    highlighter: pick(saved?.highlighter, HIGHLIGHTER_COLORS, WIDTHS.highlighter, { color: (HIGHLIGHTER_COLORS[0] as { color: string }).color, width: WIDTHS.highlighter[1] }),
  }
}

export function saveToolPrefs(prefs: ToolPrefs): void {
  writeJson(TOOLS_KEY, prefs)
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
