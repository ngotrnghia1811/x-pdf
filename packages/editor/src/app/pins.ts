import type { InkTool } from "../ink/stroke-model"
import { HIGHLIGHTER_COLORS, PEN_COLORS } from "./presets"

// The pinned colors of the toolbar (Q-A 13.4 line 4). The pen and the
// highlighter each have a list. The lists sync through the library document.
// Pure: the unit tests run it with no page.

export const MAX_PINS = 12

export const START_PINS: Record<InkTool, readonly string[]> = {
  pen: PEN_COLORS.map((swatch) => swatch.color),
  highlighter: HIGHLIGHTER_COLORS.map((swatch) => swatch.color),
}

// A color that the page can draw: "#rrggbb". The color input gives it in
// small letters, so the pins and the strokes use small letters too.
export function cleanColor(value: unknown): string | null {
  return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : null
}

// The pins of one tool from the saved value. A library that never saved a list
// gets the start pins. A saved list, even an empty one, is the list.
export function readPins(saved: unknown, tool: InkTool): string[] {
  if (!Array.isArray(saved)) return [...START_PINS[tool]]
  const pins: string[] = []
  for (const item of saved) {
    const color = cleanColor(item)
    if (color !== null && !pins.includes(color)) pins.push(color)
  }
  return pins.slice(0, MAX_PINS)
}

export type PinResult = "added" | "pinned" | "full"

// The list with one color more at the end. The color is a clean color
// (cleanColor), as the tool prefs and the color input give it.
export function addPin(pins: readonly string[], color: string): { pins: string[]; result: PinResult } {
  if (pins.includes(color)) return { pins: [...pins], result: "pinned" }
  if (pins.length >= MAX_PINS) return { pins: [...pins], result: "full" }
  return { pins: [...pins, color], result: "added" }
}

export function removePin(pins: readonly string[], color: string): string[] {
  return pins.filter((pin) => pin !== color)
}

// What the toolbar needs from the library.
export interface PinStore {
  pins(tool: InkTool): string[]
  setPins(tool: InkTool, colors: string[]): void
  onPinsChange(listener: () => void): () => void
}
