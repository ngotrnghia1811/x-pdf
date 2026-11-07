import { app } from "electron"

// The background mode of the check runs (X_PDF_BACKGROUND=1, Q-A 12.1).
// WHY: scripts/check-desktop.mjs starts two apps. A normal app takes the
// focus from the user's work. In this mode the app never becomes the front
// app, has no Dock icon, and the page keeps its timers and paint.

// Call before the app is ready.
export function enterBackgroundMode(): void {
  // WHY: the "accessory" policy makes the app one that never activates.
  app.setActivationPolicy("accessory")
  // WHY: a window that nobody sees must still paint. Without these switches
  // Chromium stops the frames of a hidden or covered window, and the
  // screenshots and the pointer steps of the checks stall.
  app.commandLine.appendSwitch("disable-renderer-backgrounding")
  app.commandLine.appendSwitch("disable-backgrounding-occluded-windows")
  app.commandLine.appendSwitch("disable-features", "CalculateNativeWindowOcclusion")
}
