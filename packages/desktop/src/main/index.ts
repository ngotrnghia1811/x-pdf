import { mkdir, readFile, rename } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { app, BrowserWindow, clipboard, ClipboardItem, dialog, ipcMain, nativeImage, shell, type IpcMainInvokeEvent } from "electron"
import type { DesktopSettings, HostCommand, HostState } from "../../../editor/src/host/host-api"
import { CHANNELS } from "../shared/channels"
import { setAppMenu } from "./app-menu"
import { appPaths, homeDir, localHostName, setUpUserData } from "./app-paths"
import { registerAppScheme, serveAppFiles } from "./app-protocol"
import { enterBackgroundMode } from "./background-mode"
import { createWindow, isAppPage } from "./create-window"
import { DiagramBridge } from "./diagrams/bridge"
import { scanRoots } from "./diagrams/scan"
import { defaultSettings, isHubAddress, loadSettings, saveSettings } from "./desktop-settings"
import { FigureAgent } from "./figure-agent"
import { FolderAgent } from "./folder-agent"
import { hostConfig, hubHost } from "./hub-address"
import { HubController } from "./hub-controller"
import { isWindowColor, loadWindowColor, saveWindowColor } from "./window-color"
import { importMarkdown } from "./markdown-import"

// The x-pdf Mac app: one window with the editor page, the hub inside the app
// on the MacBook, and the PDF folder link (P17).

setUpUserData()
registerAppScheme()

// WHY one instance per app data: two apps on one folder would both change it.
if (!app.requestSingleInstanceLock()) app.exit(0)

const paths = appPaths()
if (paths.background) enterBackgroundMode()
const defaults = defaultSettings(localHostName(), homeDir())
let settings: DesktopSettings = loadSettings(paths.settingsFile, defaults)
const hub = new HubController({ dataDir: paths.hubData, tlsDir: paths.tlsDir, editorDir: paths.editorDir })
let mainWindow: BrowserWindow | null = null
let testTrashCount = 0
// WHY: scripts/check-desktop.mjs reads the Show in Finder calls of a test run.
const shown: string[] = []
;(globalThis as { xPdfShown?: string[] }).xPdfShown = shown
// WHY: scripts/check-desktop.mjs reads the pictures that a test run "copied".
const copied: { width: number; height: number }[] = []
;(globalThis as { xPdfCopied?: { width: number; height: number }[] }).xPdfCopied = copied

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

// The diagram bridge (unit 4.8): links the oc2 workspaces of this Mac to the hub.
// WHY a restart on a change of the hub: it must follow the address of the hub.
let bridge: DiagramBridge | null = null

async function restartBridge(): Promise<void> {
  const old = bridge
  bridge = null
  await old?.stop()
  const roots = scanRoots(process.env, homeDir(), paths.test)
  // WHY none: a test run, or a Mac with no workspace folder, has nothing to link.
  if (roots.length === 0) return
  const config = hostConfig(settings, hub.ports.http)
  bridge = new DiagramBridge({ mac: localHostName() ?? os.hostname(), roots, hubHttp: config.hubHttp, hubWs: config.hubWs, log: (line) => console.log(line) })
  bridge.start()
}

function state(): HostState {
  return { settings: { ...settings }, hub: hub.state }
}

function send(channel: string, value?: unknown): void {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, value)
}

function command(value: HostCommand): void {
  send(CHANNELS.command, value)
}

// WHY: test runs must never fill the user's Trash.
async function moveToTrash(file: string): Promise<void> {
  if (!paths.testTrash) return shell.trashItem(file)
  await mkdir(paths.testTrash, { recursive: true })
  testTrashCount += 1
  await rename(file, path.join(paths.testTrash, `${testTrashCount}-${path.basename(file)}`))
}

const agent = new FolderAgent({
  manifestFile: paths.manifestFile,
  isDefault: (root) => root === defaults.folderPath,
  trash: moveToTrash,
  onChange: () => send(CHANNELS.folderChanged),
})

const figures = new FigureAgent({ onChange: () => send(CHANNELS.figuresChanged) })

// Accepts a call only from the app page in the main window.
function handle<T extends unknown[], R>(channel: string, task: (...args: T) => R | Promise<R>): void {
  ipcMain.handle(channel, (event: IpcMainInvokeEvent, ...args: unknown[]) => {
    const trusted = mainWindow !== null && event.sender === mainWindow.webContents && isAppPage(event.senderFrame?.url ?? "")
    if (!trusted) throw new Error("x-pdf refused a call from an unknown page.")
    return task(...(args as T))
  })
}

async function setSettings(change: Partial<DesktopSettings>): Promise<HostState> {
  const next: DesktopSettings = { ...settings }
  if (typeof change.runHub === "boolean") next.runHub = change.runHub
  if (typeof change.keepInkCopies === "boolean") next.keepInkCopies = change.keepInkCopies
  if (typeof change.hubAddress === "string") {
    const address = change.hubAddress.trim()
    if (!isHubAddress(address)) throw new Error(`"${address}" is not a hub address. Type a name or an IP address, for example my-mac.local.`)
    next.hubAddress = address
  }
  if (typeof change.folderPath === "string") {
    if (!path.isAbsolute(change.folderPath)) throw new Error("The PDF folder must be a full path.")
    next.folderPath = change.folderPath
  }
  if (typeof change.figureFolder === "string") {
    if (change.figureFolder !== "" && !path.isAbsolute(change.figureFolder)) throw new Error("The figure folder must be a full path.")
    next.figureFolder = change.figureFolder
  }
  const newFigures = next.figureFolder !== settings.figureFolder
  const reload = next.runHub !== settings.runHub || hubHost(next, hub.ports.http) !== hubHost(settings, hub.ports.http)
  const newFolder = next.folderPath !== settings.folderPath
  saveSettings(paths.settingsFile, next)
  settings = next
  if (settings.runHub) await hub.start()
  else await hub.stop()
  if (reload) await restartBridge()
  // WHY no move of the old files: a change of the folder writes the library
  // into the new folder and leaves the old folder as it is.
  if (newFolder) await agent.setRoot(settings.folderPath)
  if (newFigures) await figures.setRoot(settings.figureFolder)
  send(CHANNELS.stateChanged, state())
  // WHY a reload: the hub address is part of the page CSP and the sync links.
  if (reload) mainWindow?.webContents.reload()
  return state()
}

async function chooseFolder(): Promise<string | null> {
  const options: Electron.OpenDialogOptions = { title: "PDF folder", defaultPath: settings.folderPath, properties: ["openDirectory", "createDirectory"] }
  const answer = mainWindow ? await dialog.showOpenDialog(mainWindow, options) : await dialog.showOpenDialog(options)
  return answer.canceled ? null : (answer.filePaths[0] ?? null)
}

async function chooseFigureFolder(): Promise<string | null> {
  const options: Electron.OpenDialogOptions = { title: "Figure folder", defaultPath: settings.figureFolder || homeDir(), properties: ["openDirectory"] }
  const answer = mainWindow ? await dialog.showOpenDialog(mainWindow, options) : await dialog.showOpenDialog(options)
  return answer.canceled ? null : (answer.filePaths[0] ?? null)
}

async function showInFinder(relative: string): Promise<void> {
  const target = agent.absolute(relative)
  if (paths.test) {
    shown.push(target)
    return
  }
  if (relative === "") {
    const problem = await shell.openPath(target)
    if (problem) throw new Error(problem)
  } else {
    shell.showItemInFolder(target)
  }
}

// The page sends the area color of its theme. The window takes it now, and
// the next start takes it from the file (window-color.ts).
function setWindowColor(color: string): void {
  if (!isWindowColor(color)) throw new Error(`"${color}" is not a window color.`)
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.setBackgroundColor(color)
  saveWindowColor(paths.windowColorFile, color)
}

// The Screenshot of the lasso (unit 2.2): a PNG goes to the clipboard.
// WHY no write in a test run: a check must not replace the clipboard of the
// user. The run keeps the size of the picture for the check to read.
async function copyImage(png: Uint8Array): Promise<void> {
  const image = nativeImage.createFromBuffer(Buffer.from(png))
  if (image.isEmpty()) throw new Error("The picture is empty.")
  if (paths.test) {
    copied.push(image.getSize())
    return
  }
  // WHY ClipboardItem: Electron 44 writes the clipboard with this API.
  await clipboard.write([new ClipboardItem({ "image/png": new Blob([Buffer.from(png)], { type: "image/png" }) })])
}

async function openFiles(): Promise<void> {
  const options: Electron.OpenDialogOptions = { title: "Open PDF", properties: ["openFile", "multiSelections"], filters: [{ name: "PDF", extensions: ["pdf"] }] }
  const answer = mainWindow ? await dialog.showOpenDialog(mainWindow, options) : await dialog.showOpenDialog(options)
  if (answer.canceled || answer.filePaths.length === 0) return
  const files: { name: string; bytes: Uint8Array }[] = []
  for (const file of answer.filePaths) {
    try {
      files.push({ name: path.basename(file), bytes: new Uint8Array(await readFile(file)) })
    } catch (error) {
      dialog.showErrorBox("x-pdf could not open the file", `${file}: ${errorText(error)}`)
    }
  }
  if (files.length > 0) command({ kind: "open-files", files })
}

function registerIpc(): void {
  handle(CHANNELS.config, () => hostConfig(settings, hub.ports.http))
  handle(CHANNELS.state, () => state())
  handle(CHANNELS.setSettings, (change: Partial<DesktopSettings>) => setSettings(change))
  handle(CHANNELS.chooseFolder, () => chooseFolder())
  handle(CHANNELS.scanFolder, () => agent.scan())
  handle(CHANNELS.applyFolder, (ops: Parameters<FolderAgent["apply"]>[0]) => agent.apply(ops))
  handle(CHANNELS.readFolderFile, (relative: string) => agent.readFile(relative))
  handle(CHANNELS.writeInkCopy, (relative: string, bytes: Uint8Array) => agent.writeInkCopy(relative, bytes))
  handle(CHANNELS.chooseFigureFolder, () => chooseFigureFolder())
  handle(CHANNELS.scanFigures, () => figures.scan())
  handle(CHANNELS.readFigureFile, (figurePath: string) => figures.readFile(figurePath))
  handle(CHANNELS.writeFigureCopy, (figurePath: string, bytes: Uint8Array) => figures.writeCopy(figurePath, bytes))
  handle(CHANNELS.showInFinder, (relative: string) => showInFinder(relative))
  handle(CHANNELS.setWindowColor, (color: string) => setWindowColor(color))
  handle(CHANNELS.copyImage, (png: Uint8Array) => copyImage(png))
  handle(CHANNELS.copyText, async (text: string) => {
    if (typeof text !== "string" || text.length > 1_000_000) throw new Error("Invalid text")
    if (process.env["X_PDF_TEST"] === "1") {
      ;(globalThis as { xPdfCopiedText?: string }).xPdfCopiedText = text
      return
    }
    await clipboard.write([new ClipboardItem({ "text/plain": new Blob([text], { type: "text/plain" }) })])
  })
  handle(CHANNELS.importMarkdown, (file: string) => importMarkdown(file))
  handle(CHANNELS.chooseMarkdown, async () => {
    const options: Electron.OpenDialogOptions = { title: "Import Markdown", properties: ["openFile"], filters: [{ name: "Markdown", extensions: ["md", "markdown"] }] }
    const answer = mainWindow ? await dialog.showOpenDialog(mainWindow, options) : await dialog.showOpenDialog(options)
    return answer.canceled ? null : (answer.filePaths[0] ?? null)
  })
}

// WHY only the first window: a later window comes from a click of the user
// on the Dock icon, so it must show in front.
let firstWindow = true

function openWindow(): void {
  const inactive = paths.background || (firstWindow && paths.noFocusStart)
  firstWindow = false
  mainWindow = createWindow(paths.preload, paths.background, inactive, loadWindowColor(paths.windowColorFile))
  mainWindow.on("closed", () => {
    mainWindow = null
  })
}

app.on("second-instance", () => {
  if (!mainWindow) return openWindow()
  if (mainWindow.isMinimized()) mainWindow.restore()
  if (!paths.background) mainWindow.focus()
})

app.on("activate", () => {
  if (app.isReady() && !mainWindow) openWindow()
})

// WHY the app stays open with no window on the Mac: the hub keeps serving
// the iPads. Cmd+Q quits.
app.on("window-all-closed", () => undefined)

let stopping = false
app.on("will-quit", (event) => {
  if (stopping) return
  stopping = true
  event.preventDefault()
  agent.stop()
  figures.stop()
  void bridge?.stop().catch(() => undefined)
  // WHY exit and not quit: a second quit after preventDefault did not end
  // the app in Electron 44. The windows are closed at this point.
  void hub.stop().finally(() => app.exit(0))
})

void app.whenReady().then(async () => {
  serveAppFiles(paths.editorDir, () => hubHost(settings, hub.ports.http))
  registerIpc()
  setAppMenu({ openFiles: () => void openFiles(), command })
  if (settings.runHub) await hub.start()
  await restartBridge()
  await agent.setRoot(settings.folderPath)
  await figures.setRoot(settings.figureFolder)
  openWindow()
})
