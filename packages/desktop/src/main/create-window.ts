import { BrowserWindow, shell } from "electron"
import { APP_URL } from "./app-protocol"

// The one window of the app, like x-editor create-window.ts.
// WHY these options: the page runs the editor bundle and talks to the main
// process only through the preload API (contextIsolation, sandbox, no Node).

export function isAppPage(url: string): boolean {
  return url.startsWith(APP_URL)
}

export function createWindow(preload: string): BrowserWindow {
  const window = new BrowserWindow({
    width: 1200,
    height: 860,
    minWidth: 520,
    minHeight: 420,
    title: "x-pdf",
    show: false,
    webPreferences: {
      preload,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  })
  window.once("ready-to-show", () => window.show())
  // WHY: a drop of a file onto the page or a bad link must not leave the app.
  window.webContents.on("will-navigate", (event, url) => {
    if (!isAppPage(url)) event.preventDefault()
  })
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (/^(https?:|mailto:)/.test(url)) void shell.openExternal(url)
    return { action: "deny" }
  })
  void window.loadURL(APP_URL)
  return window
}
