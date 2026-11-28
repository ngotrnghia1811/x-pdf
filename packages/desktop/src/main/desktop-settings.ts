import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import path from "node:path"
import type { DesktopSettings } from "../../../editor/src/host/host-api"

// The settings of this Mac, in a JSON file in the app data (Q-A 6.3). Each
// device keeps its own settings. Like x-editor hub-settings.ts, the reader
// never throws: a missing, broken or wrong file gives the defaults.

export const HUB_MAC = "my-mac"
export const DEFAULT_HUB_ADDRESS = `${HUB_MAC}.local`

// WHY the MacBook only: the hub runs on the MacBook my-mac (Q-A 2.5).
export function defaultSettings(localHostName: string | null, home: string): DesktopSettings {
  return {
    runHub: localHostName === HUB_MAC,
    hubAddress: DEFAULT_HUB_ADDRESS,
    folderPath: path.join(home, "Documents", "x-pdf"),
    keepInkCopies: false,
    // WHY empty: the user sets the folder on the MacBook only (Q-A 2:16.4). With
    // no folder, a Mac neither scans nor writes.
    figureFolder: "",
  }
}

// "host" or "host:port", for example "my-mac.local" or "192.0.2.237:17027".
export function isHubAddress(value: string): boolean {
  const match = /^([A-Za-z0-9]([A-Za-z0-9.-]{0,251}[A-Za-z0-9])?)(:(\d{1,5}))?$/.exec(value)
  if (!match) return false
  const port = match[4] === undefined ? 1 : Number(match[4])
  return port >= 1 && port <= 65535
}

// Takes each valid field of the file and the default for the others.
export function parseSettings(text: string | null, defaults: DesktopSettings): DesktopSettings {
  if (text === null) return { ...defaults }
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return { ...defaults }
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return { ...defaults }
  const value = raw as Record<string, unknown>
  return {
    runHub: typeof value["runHub"] === "boolean" ? value["runHub"] : defaults.runHub,
    hubAddress: typeof value["hubAddress"] === "string" && isHubAddress(value["hubAddress"]) ? value["hubAddress"] : defaults.hubAddress,
    folderPath: typeof value["folderPath"] === "string" && path.isAbsolute(value["folderPath"]) ? value["folderPath"] : defaults.folderPath,
    keepInkCopies: typeof value["keepInkCopies"] === "boolean" ? value["keepInkCopies"] : defaults.keepInkCopies,
    figureFolder: typeof value["figureFolder"] === "string" && (value["figureFolder"] === "" || path.isAbsolute(value["figureFolder"])) ? value["figureFolder"] : defaults.figureFolder,
  }
}

export function loadSettings(file: string, defaults: DesktopSettings): DesktopSettings {
  let text: string | null = null
  try {
    text = readFileSync(file, "utf8")
  } catch {
    text = null
  }
  return parseSettings(text, defaults)
}

// WHY a temp file and a rename: a cut write must not leave half a file.
export function saveSettings(file: string, settings: DesktopSettings): void {
  mkdirSync(path.dirname(file), { recursive: true })
  const temp = `${file}.tmp`
  writeFileSync(temp, `${JSON.stringify(settings, null, 2)}\n`)
  renameSync(temp, file)
}
