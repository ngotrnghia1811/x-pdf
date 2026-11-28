// The IPC channel names between the main process and the preload script.

export const CHANNELS = {
  config: "x-pdf:config",
  state: "x-pdf:state",
  setSettings: "x-pdf:set-settings",
  chooseFolder: "x-pdf:choose-folder",
  scanFolder: "x-pdf:scan-folder",
  applyFolder: "x-pdf:apply-folder",
  readFolderFile: "x-pdf:read-folder-file",
  writeInkCopy: "x-pdf:write-ink-copy",
  chooseFigureFolder: "x-pdf:choose-figure-folder",
  scanFigures: "x-pdf:scan-figures",
  readFigureFile: "x-pdf:read-figure-file",
  writeFigureCopy: "x-pdf:write-figure-copy",
  showInFinder: "x-pdf:show-in-finder",
  setWindowColor: "x-pdf:set-window-color",
  copyImage: "x-pdf:copy-image",
  copyText: "x-pdf:copy-text",
  importMarkdown: "x-pdf:import-markdown",
  chooseMarkdown: "x-pdf:choose-markdown",
  // Events from the main process to the page.
  folderChanged: "x-pdf:folder-changed",
  figuresChanged: "x-pdf:figures-changed",
  command: "x-pdf:command",
  stateChanged: "x-pdf:state-changed",
} as const
