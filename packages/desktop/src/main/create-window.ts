import { BrowserWindow, shell } from "electron"
import { APP_URL } from "./app-protocol"

// The one window of the app, like x-editor create-window.ts.
// WHY these options: the page runs the editor bundle and talks to the main
// process only through the preload API (contextIsolation, sandbox, no Node).

export function isAppPage(url: string): boolean {
  return url.startsWith(APP_URL)
}

// background: the check mode (X_PDF_BACKGROUND=1). inactive: show the window
// without the focus (the check mode, or the first window after an install).
// color: the area color of the last theme (window-color.ts). The window shows
// it until the page paints.
export function createWindow(preload: string, background: boolean, inactive: boolean, color: string): BrowserWindow {
  const window = new BrowserWindow({
    width: 1200,
    height: 860,
    minWidth: 520,
    minHeight: 420,
    title: "x-pdf",
    show: false,
    backgroundColor: color,
    webPreferences: {
      preload,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      // WHY: a check window sits behind the user's work. It must keep its timers.
      backgroundThrottling: !background,
    },
  })
  // WHY showInactive: show() makes the window key and takes the focus from
  // the user's work (Q-A 12.1). open -g alone does not stop that.
  window.once("ready-to-show", () => (inactive ? window.showInactive() : window.show()))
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
