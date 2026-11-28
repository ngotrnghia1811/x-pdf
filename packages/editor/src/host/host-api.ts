import type { FigureScanAnswer } from "../figures/figure-types"
import type { ApplyAnswer, DiskOp, ScanAnswer } from "../folder/folder-types"

// The narrow API that the Mac app gives to the page (packages/desktop/src/
// preload/preload.ts). A browser on an iPad has no host. Then the page uses
// its own origin as the hub and has no PDF folder.

// The hub address of the page, for example "http://127.0.0.1:17027".
export interface HostConfig {
  hubHttp: string
  hubWs: string
}

// The settings of one Mac. Each device keeps its own settings.
export interface DesktopSettings {
  runHub: boolean
  // host or host:port of the hub, for example "my-mac.local".
  hubAddress: string
  // The absolute path of the PDF folder.
  folderPath: string
  // Rewrites "name (ink).pdf" next to a PDF after each change (Q-A 12.5 line 5).
  keepInkCopies: boolean
  // The absolute path of the figure folder (unit 4.14), or "" for none. Only
  // the Mac that has the folder scans it and writes the "(ink).png" copies.
  figureFolder: string
}

// The hub inside the Mac app.
export interface HubState {
  running: boolean
  // The reason when the hub did not start, else null.
  error: string | null
  // The address of the app for the iPads while the hub runs, for example
  // https://my-mac.local:17028 (Q-A 8.3 line 1). Else null.
  ipadAddress: string | null
}

export interface HostState {
  settings: DesktopSettings
  hub: HubState
}

export type HostCommand =
  | { kind: "undo" }
  | { kind: "redo" }
  | { kind: "settings" }
  | { kind: "import-markdown" }
  | { kind: "open-files"; files: { name: string; bytes: Uint8Array }[] }

export type MarkdownResult =
  | { ok: true; name: string; bytes: Uint8Array; note: string }
  | { ok: false; error: string }

// A disk change with the bytes that it writes.
export type DiskOpWithBytes = DiskOp & { bytes?: Uint8Array }

export interface XPdfHost {
  config(): Promise<HostConfig>
  state(): Promise<HostState>
  // Saves the change. A change of the hub switch or address reloads the page.
  setSettings(change: Partial<DesktopSettings>): Promise<HostState>
  // A folder picker. Null when the user cancels.
  chooseFolder(): Promise<string | null>
  scanFolder(): Promise<ScanAnswer>
  applyFolder(ops: DiskOpWithBytes[]): Promise<ApplyAnswer>
  readFolderFile(path: string): Promise<Uint8Array>
  // Writes the export of a PDF as "name (ink).pdf" next to the original, for
  // example "Math/Notes.pdf" gives "Math/Notes (ink).pdf". Returns the path of
  // the copy. It replaces an older copy and never touches the original.
  writeInkCopy(pdfPath: string, bytes: Uint8Array): Promise<string>
  // The figure folder (unit 4.14). WHY optional: an older Mac bridge has none.
  // Scans the PNG files, reads one, or writes "name (ink).png" next to one.
  chooseFigureFolder?(): Promise<string | null>
  scanFigures?(): Promise<FigureScanAnswer>
  readFigureFile?(figurePath: string): Promise<Uint8Array>
  writeFigureCopy?(figurePath: string, bytes: Uint8Array): Promise<string>
  onFigureChange?(listener: () => void): void
  // A path in the PDF folder, "" for the folder itself.
  showInFinder(path: string): Promise<void>
  // The area color of the theme in use, "#rrggbb". The window takes it as its
  // background now and at the next start, so no white flash shows.
  setWindowColor(color: string): Promise<void>
  // Puts a PNG picture on the clipboard. The Screenshot of the lasso uses it.
  copyImage(png: Uint8Array): Promise<void>
  copyText(text: string): Promise<void>
  // WHY optional: older Mac bridges and the iPads have no Markdown converter.
  importMarkdown?(path: string): Promise<MarkdownResult>
  chooseMarkdown?(): Promise<string | null>
  pathForFile?(file: File): string
  onFolderChange(listener: () => void): void
  onCommand(listener: (command: HostCommand) => void): void
  onState(listener: (state: HostState) => void): void
}

declare global {
  interface Window {
    xPdfHost?: XPdfHost
  }
}

export function host(): XPdfHost | null {
  return window.xPdfHost ?? null
}
