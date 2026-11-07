import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import path from "node:path"

// The background color of the window, in a JSON file in the app data
// (Q-A 13.4 line 5). The page sends the area color of its theme. The next
// start uses it for the window, so no white flash shows before the page paints.
//
// WHY not in settings.json: it is no setting of the user. The page decides it
// from the theme of this Mac, and the page sends it again at each start.

// The area color of the Light theme (app/themes.ts).
export const DEFAULT_WINDOW_COLOR = "#e9e9ee"

export function isWindowColor(value: unknown): value is string {
  return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value)
}

// A broken or missing file gives the default. The reader never throws.
export function parseWindowColor(text: string | null): string {
  if (text === null) return DEFAULT_WINDOW_COLOR
  try {
    const raw = JSON.parse(text) as { color?: unknown } | null
    return isWindowColor(raw?.color) ? raw.color : DEFAULT_WINDOW_COLOR
  } catch {
    return DEFAULT_WINDOW_COLOR
  }
}

export function loadWindowColor(file: string): string {
  try {
    return parseWindowColor(readFileSync(file, "utf8"))
  } catch {
    return DEFAULT_WINDOW_COLOR
  }
}

// WHY a temp file and a rename: a cut write must not leave half a file.
export function saveWindowColor(file: string, color: string): void {
  mkdirSync(path.dirname(file), { recursive: true })
  const temp = `${file}.tmp`
  writeFileSync(temp, `${JSON.stringify({ color })}\n`)
  renameSync(temp, file)
}
