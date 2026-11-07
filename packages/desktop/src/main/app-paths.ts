import { execFileSync } from "node:child_process"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { app } from "electron"
import { hubDataDir } from "../../../hub/src/data-dir"

// The folders and files of the Mac app. The test variables let
// scripts/check-desktop.mjs run two apps with temp folders.
//
// - X_PDF_USER_DATA_DIR: the app data (settings, manifest, Electron data).
// - X_PDF_DATA_DIR: the hub data (default ~/Library/Application Support/x-pdf/hub).
// - X_PDF_TLS_DIR: the TLS files of the hub (default <app data>/tls).
// - X_PDF_TEST_TRASH_DIR: a folder that takes the place of the macOS Trash.
// - X_PDF_TEST=1: Show in Finder records the path and opens nothing.
// - X_PDF_BACKGROUND=1: the app never takes the focus (see background-mode.ts).
// - Argument --no-focus: the first window shows without the focus. The
//   install script starts the app with it (open -g ... --args --no-focus).

export interface AppPaths {
  userData: string
  settingsFile: string
  windowColorFile: string
  manifestFile: string
  tlsDir: string
  hubData: string
  editorDir: string
  preload: string
  testTrash: string | null
  test: boolean
  background: boolean
  noFocusStart: boolean
}

// Call before the app is ready.
// WHY a fixed folder name: Electron names the app data folder after the
// package name "@x-pdf/desktop". The install script writes the TLS files to
// ~/Library/Application Support/x-pdf/tls, and the hub data is in the same
// x-pdf folder, so the app data must be there too.
export function setUpUserData(): void {
  const dir = process.env["X_PDF_USER_DATA_DIR"]
  app.setPath("userData", dir || path.join(app.getPath("appData"), "x-pdf"))
}

export function appPaths(): AppPaths {
  const userData = app.getPath("userData")
  const here = path.dirname(fileURLToPath(import.meta.url))
  return {
    userData,
    settingsFile: path.join(userData, "settings.json"),
    windowColorFile: path.join(userData, "window-color.json"),
    manifestFile: path.join(userData, "folder-manifest.json"),
    tlsDir: process.env["X_PDF_TLS_DIR"] || path.join(userData, "tls"),
    hubData: hubDataDir(),
    // WHY two places: the installed app has the editor build in its
    // resources. A start from the repo uses packages/editor/dist.
    editorDir: app.isPackaged ? path.join(process.resourcesPath, "editor") : path.resolve(app.getAppPath(), "..", "editor", "dist"),
    preload: path.join(here, "..", "preload", "preload.cjs"),
    testTrash: process.env["X_PDF_TEST_TRASH_DIR"] || null,
    test: process.env["X_PDF_TEST"] === "1",
    background: process.env["X_PDF_BACKGROUND"] === "1",
    noFocusStart: process.argv.includes("--no-focus"),
  }
}

export function localHostName(): string | null {
  try {
    return execFileSync("scutil", ["--get", "LocalHostName"], { encoding: "utf8", timeout: 3000 }).trim() || null
  } catch {
    return null
  }
}

export function homeDir(): string {
  return os.homedir()
}
