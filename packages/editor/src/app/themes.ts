import { TAG_COLORS } from "../library/tags"

// The themes of the app frame (Q-A 13.4 line 5). Pure code: the unit tests
// run the table and the contrast rule with no page.
//
// A theme colors the toolbar, the panels, the file list, Settings, the dialogs,
// the menus and the area around the pages. It never colors a PDF page, a
// template page (blank, lined and grid paper stay white), the ink, the page
// pictures or the Export.
//
// The colors come from the themes of x-editor of the same name: Sepia is
// "sepia-paper". Solarized light, Solarized dark and Nord keep their name.
// x-editor has no plain dark theme, so Dark is "high-contrast-dark" softened
// with the blue of Light. Light keeps the colors that x-pdf had before the
// themes. Two accents are lighter or darker than in x-editor, so that accent
// text reads at 4.5 to 1 on the toolbar (themes.test.ts).

export type ThemeName = "light" | "dark" | "sepia" | "solarized-light" | "solarized-dark" | "nord" | "high-contrast"
export type ThemeChoice = "system" | ThemeName

export interface ThemeColors {
  scheme: "light" | "dark"
  text: string
  muted: string
  accent: string
  // The text on a fill of the accent color.
  onAccent: string
  danger: string
  // The toolbar, the panels and the bar of the list.
  bar: string
  // The file list, the menus, the dialogs, the fields and the buttons.
  surface: string
  // The area around the pages.
  pageBg: string
  line: string
  lineStrong: string
  rowLine: string
  // The line under a folder row. It is darker than rowLine and calmer than line (Q-A 2:8.7 line 2).
  folderLine: string
  hover: string
  selected: string
  // A drop target of a drag.
  drop: string
  // The look of the Lock button when it is on, and of a held page picture.
  warnBg: string
  warnLine: string
  warnText: string
  success: string
  warning: string
  // The icon of a PDF in the file list.
  icon: string
  // The share of the first tag color that a tagged row mixes into the list ground (Q-A 2:8.5).
  // The text on the mix must read at 4.5 to 1 for each tag color (themes.test.ts).
  tintMix: string
}

export const THEMES: Record<ThemeName, ThemeColors> = {
  light: {
    scheme: "light",
    text: "#1d1d1f",
    muted: "#66666b",
    accent: "#1f4fbf",
    onAccent: "#ffffff",
    danger: "#c62828",
    bar: "#f7f7f9",
    surface: "#ffffff",
    pageBg: "#e9e9ee",
    line: "#d9d9de",
    lineStrong: "#b8b8c0",
    rowLine: "#f0f0f2",
    folderLine: "#dfdfe4",
    hover: "#f0f0f2",
    selected: "#e3e8f6",
    drop: "#dbe6ff",
    warnBg: "#fff4d6",
    warnLine: "#c98a00",
    warnText: "#7a5200",
    success: "#1d7a3a",
    warning: "#9a5b00",
    icon: "#3d7be0",
    tintMix: "15%",
  },
  dark: {
    scheme: "dark",
    text: "#f2f2f2",
    muted: "#b0b0b8",
    accent: "#6aa4ff",
    onAccent: "#0d0d0d",
    danger: "#ff8a84",
    bar: "#2a2a2d",
    surface: "#1c1c1e",
    pageBg: "#121213",
    line: "#48484d",
    lineStrong: "#5f5f66",
    rowLine: "#2c2c30",
    folderLine: "#3d3d42",
    hover: "#34343a",
    selected: "#2f3f5e",
    drop: "#34507f",
    warnBg: "#4a3b12",
    warnLine: "#d9a21b",
    warnText: "#ffd98a",
    success: "#7fd68f",
    warning: "#f0b44c",
    icon: "#6aa4ff",
    tintMix: "18%",
  },
  sepia: {
    scheme: "light",
    text: "#3e2f1c",
    muted: "#6a5537",
    accent: "#9c4a1a",
    onAccent: "#ffffff",
    danger: "#8f1f16",
    bar: "#f0e5cd",
    surface: "#f8f1e3",
    pageBg: "#e6dabf",
    line: "#cbb792",
    lineStrong: "#b39d72",
    rowLine: "#eadfc6",
    folderLine: "#d9c9a8",
    hover: "#e9e1d3",
    selected: "#ebdac7",
    drop: "#e2c8a8",
    warnBg: "#f6e3b0",
    warnLine: "#b07a00",
    warnText: "#5c3a00",
    success: "#2f5a26",
    warning: "#6e3f00",
    icon: "#9c4a1a",
    tintMix: "15%",
  },
  "solarized-light": {
    scheme: "light",
    text: "#073642",
    muted: "#475b62",
    accent: "#1b6ca8",
    onAccent: "#ffffff",
    danger: "#a8231f",
    bar: "#eee8d5",
    surface: "#fdf6e3",
    pageBg: "#e2dcc8",
    line: "#93a1a1",
    lineStrong: "#839496",
    rowLine: "#eee8d5",
    folderLine: "#d3cdb9",
    hover: "#e6e0cc",
    selected: "#d9e6e8",
    drop: "#c5dde6",
    warnBg: "#f3e2a9",
    warnLine: "#b58900",
    warnText: "#5a4300",
    success: "#4f5b00",
    warning: "#7a5c00",
    icon: "#268bd2",
    tintMix: "15%",
  },
  "solarized-dark": {
    scheme: "dark",
    text: "#eee8d5",
    muted: "#b4bdba",
    accent: "#5aaee8",
    onAccent: "#002b36",
    danger: "#f7928d",
    bar: "#073642",
    surface: "#002b36",
    pageBg: "#001f27",
    line: "#657b83",
    lineStrong: "#586e75",
    rowLine: "#073642",
    folderLine: "#145062",
    hover: "#0d4552",
    selected: "#134b5f",
    drop: "#1a6178",
    warnBg: "#4a4000",
    warnLine: "#b58900",
    warnText: "#f0d27a",
    success: "#a8bd28",
    warning: "#e0b12b",
    icon: "#268bd2",
    tintMix: "18%",
  },
  nord: {
    scheme: "dark",
    text: "#eceff4",
    muted: "#d8dee9",
    accent: "#88c0d0",
    onAccent: "#2e3440",
    danger: "#f0b4b9",
    bar: "#3b4252",
    surface: "#2e3440",
    pageBg: "#242933",
    line: "#616e88",
    lineStrong: "#4c566a",
    rowLine: "#3b4252",
    folderLine: "#505a70",
    hover: "#434c5e",
    selected: "#4c566a",
    drop: "#5e81ac",
    warnBg: "#5a4a22",
    warnLine: "#ebcb8b",
    warnText: "#ebcb8b",
    success: "#b9d2a4",
    warning: "#ebcb8b",
    icon: "#88c0d0",
    tintMix: "18%",
  },
  "high-contrast": {
    scheme: "dark",
    text: "#ffffff",
    muted: "#ffffff",
    accent: "#ffff00",
    onAccent: "#000000",
    danger: "#ff9999",
    bar: "#000000",
    surface: "#000000",
    pageBg: "#000000",
    line: "#ffffff",
    lineStrong: "#ffffff",
    rowLine: "#ffffff",
    folderLine: "#ffffff",
    hover: "#000000",
    selected: "#000000",
    drop: "#000000",
    warnBg: "#000000",
    warnLine: "#ffff00",
    warnText: "#ffff00",
    success: "#99ff99",
    warning: "#ffff00",
    icon: "#ffffff",
    tintMix: "18%",
  },
}

export const THEME_CHOICES: readonly { value: ThemeChoice; label: string }[] = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
  { value: "sepia", label: "Sepia" },
  { value: "solarized-light", label: "Solarized light" },
  { value: "solarized-dark", label: "Solarized dark" },
  { value: "nord", label: "Nord" },
  { value: "high-contrast", label: "High contrast" },
]

// The saved choice. Anything unknown gives System, the default.
export function parseTheme(saved: unknown): ThemeChoice {
  return THEME_CHOICES.some((choice) => choice.value === saved) ? (saved as ThemeChoice) : "system"
}

// System follows the light or dark mode of the device.
export function resolveTheme(choice: ThemeChoice, prefersDark: boolean): ThemeName {
  return choice === "system" ? (prefersDark ? "dark" : "light") : choice
}

// The CSS variable of each color: "surface" is "--surface", "onAccent" is
// "--on-accent".
export function cssVariable(key: keyof ThemeColors): string {
  return `--${key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`
}

// The variables of a theme, ready for the root element.
export function themeVariables(name: ThemeName): [string, string][] {
  const colors = THEMES[name]
  const own = (Object.keys(colors) as (keyof ThemeColors)[]).filter((key) => key !== "scheme").map((key): [string, string] => [cssVariable(key), colors[key]])
  // The icon color of a tagged folder, one for each tag (unit 4.11, Q-A 2:10.2 line 6).
  const icons = TAG_COLORS.map((item): [string, string] => [`--tag-icon-${item.tag}`, folderIconColor(item.color, name)])
  return [...own, ...icons]
}

// ---- Contrast (WCAG 2) ---------------------------------------------------

function channel(hex: string, at: number): number {
  const value = Number.parseInt(hex.slice(at, at + 2), 16) / 255
  return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
}

function luminance(hex: string): number {
  return 0.2126 * channel(hex, 1) + 0.7152 * channel(hex, 3) + 0.0722 * channel(hex, 5)
}

export function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number]
  return (light + 0.05) / (dark + 0.05)
}

// ---- The tint of a tagged row (Q-A 2:8.5) ---------------------------------

// `share` of `top` over `ground`, per channel in sRGB. This is what the CSS rule
// `color-mix(in srgb, <top> <share>, <ground>)` draws, so a unit test can read the
// ground that a tagged row has.
export function mixColors(top: string, ground: string, share: number): string {
  const mixed = [1, 3, 5].map((at) => {
    const a = Number.parseInt(top.slice(at, at + 2), 16)
    const b = Number.parseInt(ground.slice(at, at + 2), 16)
    return Math.round(a * share + b * (1 - share))
      .toString(16)
      .padStart(2, "0")
  })
  return `#${mixed.join("")}`
}

// The ground of a row with the tint of `tagColor`, in a theme.
export function tintGround(tagColor: string, theme: ThemeName): string {
  const colors = THEMES[theme]
  return mixColors(tagColor, colors.surface, Number.parseInt(colors.tintMix, 10) / 100)
}

// ---- The icon of a tagged folder (unit 4.11, Q-A 2:10.2 line 6) -------------

// A graphic needs 3 to 1 against its ground (WCAG 1.4.11).
export const ICON_CONTRAST = 3
// WHY: the folder icon is drawn at 85 percent opacity (icons.ts), so it reads weaker than its color.
export const ICON_OPACITY = 0.85

// The icon color of a folder whose first tag has `tagColor`, in a theme. It is the tag color. A tag
// color that reads too weak on the tinted row or on the selected row (yellow, for example) moves
// toward the text color in steps of 5 percent, until the icon, as drawn, reads at 3 to 1 on both grounds.
export function folderIconColor(tagColor: string, theme: ThemeName): string {
  const colors = THEMES[theme]
  const grounds = [tintGround(tagColor, theme), colors.selected]
  for (let share = 0; share <= 1.0001; share += 0.05) {
    const color = mixColors(colors.text, tagColor, Math.min(share, 1))
    if (grounds.every((ground) => contrast(mixColors(color, ground, ICON_OPACITY), ground) >= ICON_CONTRAST)) return color
  }
  return colors.text
}

// The pairs of text and ground that the app draws. Each one must read at 4.5
// to 1. The icons use the text color of their button, so they are in the pairs.
export const CONTRAST_PAIRS: readonly (readonly [keyof ThemeColors, keyof ThemeColors])[] = [
  ["text", "surface"],
  ["text", "bar"],
  ["text", "pageBg"],
  ["text", "hover"],
  ["text", "selected"],
  ["muted", "surface"],
  ["muted", "bar"],
  ["muted", "selected"],
  ["accent", "surface"],
  ["accent", "bar"],
  ["onAccent", "accent"],
  ["danger", "surface"],
  ["danger", "bar"],
  ["danger", "hover"],
  ["success", "surface"],
  ["success", "bar"],
  ["warning", "surface"],
  ["warning", "bar"],
  ["warnText", "warnBg"],
  ["text", "warnBg"],
]
