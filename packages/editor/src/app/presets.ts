// The color presets (Q-A 5.3 line 4, Q-A 13.4 line 4). The sizes are in app/sizes.ts.

export interface Swatch {
  name: string
  color: string
}

// The pins that every library starts with (app/pins.ts).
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

// The grid of the color picker: 4 rows of 6. Each color reads on white paper.
// Row 1 is dark and gray, row 2 is blue and teal, row 3 is green and yellow,
// row 4 is orange, red and pink. The 9 start pins are in the grid.
export const COLOR_GRID: Swatch[] = [
  { name: "Black", color: "#1a1a1a" },
  { name: "Dark gray", color: "#4d4d52" },
  { name: "Gray", color: "#8a8a90" },
  { name: "Brown", color: "#7b4a24" },
  { name: "Navy", color: "#14307a" },
  { name: "Teal", color: "#0e6b73" },
  { name: "Blue", color: "#1f4fbf" },
  { name: "Sky blue", color: "#2b8fe0" },
  { name: "Cyan", color: "#14a3b8" },
  { name: "Mint", color: "#35c8a0" },
  { name: "Light blue", color: "#7fcdf5" },
  { name: "Violet", color: "#5b3fd6" },
  { name: "Dark green", color: "#1c5e2e" },
  { name: "Green", color: "#2a8f3f" },
  { name: "Olive", color: "#6b8f1a" },
  { name: "Light green", color: "#5fd35a" },
  { name: "Yellow", color: "#ffd60a" },
  { name: "Amber", color: "#f5a800" },
  { name: "Orange", color: "#ef7d00" },
  { name: "Red", color: "#d62828" },
  { name: "Crimson", color: "#a3153f" },
  { name: "Magenta", color: "#c2278f" },
  { name: "Purple", color: "#7b3fbf" },
  { name: "Pink", color: "#ff6fae" },
]

// The name of a color of the grid, or the code of any other color.
export function colorName(color: string): string {
  return COLOR_GRID.find((swatch) => swatch.color === color)?.name ?? color
}
