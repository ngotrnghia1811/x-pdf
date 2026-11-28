import { contextBridge, ipcRenderer, webUtils } from "electron"
import type { HostCommand, HostState, XPdfHost } from "../../../editor/src/host/host-api"
import { CHANNELS } from "../shared/channels"

// The narrow API of the Mac app for the page (window.xPdfHost). WHY narrow:
// the page has no Node access (contextIsolation on, nodeIntegration off), and
// each call does one named task in the main process.

const xPdfHost: XPdfHost = {
  config: () => ipcRenderer.invoke(CHANNELS.config),
  state: () => ipcRenderer.invoke(CHANNELS.state),
  setSettings: (change) => ipcRenderer.invoke(CHANNELS.setSettings, change),
  chooseFolder: () => ipcRenderer.invoke(CHANNELS.chooseFolder),
  scanFolder: () => ipcRenderer.invoke(CHANNELS.scanFolder),
  applyFolder: (ops) => ipcRenderer.invoke(CHANNELS.applyFolder, ops),
  readFolderFile: (path) => ipcRenderer.invoke(CHANNELS.readFolderFile, path),
  writeInkCopy: (pdfPath, bytes) => ipcRenderer.invoke(CHANNELS.writeInkCopy, pdfPath, bytes),
  chooseFigureFolder: () => ipcRenderer.invoke(CHANNELS.chooseFigureFolder),
  scanFigures: () => ipcRenderer.invoke(CHANNELS.scanFigures),
  readFigureFile: (figurePath) => ipcRenderer.invoke(CHANNELS.readFigureFile, figurePath),
  writeFigureCopy: (figurePath, bytes) => ipcRenderer.invoke(CHANNELS.writeFigureCopy, figurePath, bytes),
  showInFinder: (path) => ipcRenderer.invoke(CHANNELS.showInFinder, path),
  setWindowColor: (color) => ipcRenderer.invoke(CHANNELS.setWindowColor, color),
  copyImage: (png) => ipcRenderer.invoke(CHANNELS.copyImage, png),
  copyText: (text) => ipcRenderer.invoke(CHANNELS.copyText, text),
  importMarkdown: (path) => ipcRenderer.invoke(CHANNELS.importMarkdown, path),
  chooseMarkdown: () => ipcRenderer.invoke(CHANNELS.chooseMarkdown),
  pathForFile: (file) => webUtils.getPathForFile(file),
  onFolderChange: (listener) => {
    ipcRenderer.on(CHANNELS.folderChanged, () => listener())
  },
  onFigureChange: (listener) => {
    ipcRenderer.on(CHANNELS.figuresChanged, () => listener())
  },
  onCommand: (listener) => {
    ipcRenderer.on(CHANNELS.command, (_event, command: HostCommand) => listener(command))
  },
  onState: (listener) => {
    ipcRenderer.on(CHANNELS.stateChanged, (_event, state: HostState) => listener(state))
  },
}

contextBridge.exposeInMainWorld("xPdfHost", xPdfHost)
