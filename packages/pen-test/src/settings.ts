import { LABELS, type Settings } from "./types"

const KEY = "x-pdf-pen-test-settings"

export const DEFAULT_SETTINGS: Settings = {
  deviceLabel: "ipad",
  path: "pointer",
  drawWith: "auto",
  pressure: "auto",
  label: "stylus",
}

// Reads the settings from localStorage. A missing or bad value falls back to
// the default. localStorage can throw (private mode), so every access is guarded.
export function loadSettings(): Settings {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Settings>
    return {
      deviceLabel: typeof raw.deviceLabel === "string" ? raw.deviceLabel : DEFAULT_SETTINGS.deviceLabel,
      path: raw.path === "pointer" || raw.path === "touch" ? raw.path : DEFAULT_SETTINGS.path,
      drawWith: raw.drawWith === "auto" || raw.drawWith === "pen" || raw.drawWith === "both" ? raw.drawWith : DEFAULT_SETTINGS.drawWith,
      pressure: raw.pressure === "auto" || raw.pressure === "use" || raw.pressure === "simulate" ? raw.pressure : DEFAULT_SETTINGS.pressure,
      label: LABELS.includes(raw.label as never) ? (raw.label as Settings["label"]) : DEFAULT_SETTINGS.label,
    }
  } catch {
    return { ...DEFAULT_SETTINGS }
  }
}

export function saveSettings(settings: Settings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings))
  } catch {
    // The settings are lost when the page closes. The test still works.
  }
}
