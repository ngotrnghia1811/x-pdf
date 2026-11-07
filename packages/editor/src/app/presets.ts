import type { InkTool } from "../ink/stroke-model"

// The color presets (Q-A 5.3 line 4). The sizes are in app/sizes.ts.

export interface Swatch {
  name: string
  color: string
}

export const PEN_COLORS: Swatch[] = [
  { name: "Black", color: "#1a1a1a" },
  { name: "Blue", color: "#1f4fbf" },
  { name: "Red", color: "#d62828" },
  { name: "Green", color: "#2a8f3f" },
  { name: "Orange", color: "#ef7d00" },
  { name: "Purple", color: "#7b3fbf" },
]

export const HIGHLIGHTER_COLORS: Swatch[] = [
  { name: "Yellow", color: "#ffd60a" },
  { name: "Green", color: "#5fd35a" },
  { name: "Pink", color: "#ff6fae" },
]

export const HIGHLIGHTER_ALPHA = 0.35

export function colorsOf(tool: InkTool): Swatch[] {
  return tool === "pen" ? PEN_COLORS : HIGHLIGHTER_COLORS
}
