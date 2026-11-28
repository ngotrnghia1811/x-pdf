import "./style.css"
import { loadToolbarOrder, saveToolbarOrder, loadFloatingPrefs, saveFloatingPrefs } from "./app/prefs"
import { setBuildUpdate, startBuildBadge } from "./app/build-badge"
import { testHooks } from "./app/test-hooks"
import { watchUpdate } from "./app/build-update"
import { clientLog, startClientLog } from "./app/client-log-setup"
import { installPenTap } from "./input/pen-tap-dom"
import { IssueApi } from "./issues/issue-api"
import { IssueQueue } from "./issues/issue-queue"
import { IssueStore } from "./issues/issue-store"
import { IssuePanel } from "./issues/issues-section"
import { VisualIssueReporter } from "./issues/reporter"
import {
  deviceId,
  forgetViewPrefs,
  loadHiddenButtons,
  loadScribbleErase,
  loadToolPrefs,
  loadUiScale,
  loadViewState,
  saveHiddenButtons,
  saveScribbleErase,
  saveUiScale,
  saveViewState,
} from "./app/prefs"
import { ThemeController } from "./app/theme-apply"
import { THEMES, THEME_CHOICES } from "./app/themes"
import type { ToolbarButtonId } from "./app/toolbar-buttons"
import { applyUiScale } from "./app/ui-scale"
import { exportPdfBytes, type ExportParts } from "./export/export-job"
import { Exporter, type ExportOutcome } from "./export/exporter"
import { hasChanges } from "./export/ink-changes"
import { InkCopyKeeper, type KeeperFile } from "./export/ink-copy-keeper"
import { makeNotebookPdf } from "./export/notebook-pdf"
import { withStoredFile } from "./export/stored-file"
import { figureCopyBytes } from "./figures/figure-copy-job"
import { FigureLink, canLinkFigures } from "./figures/figure-link"
import { inFigureFolder } from "./figures/figure-path"
import { FolderLink, type StoredBytes } from "./folder/folder-link"
import { host, type HostState } from "./host/host-api"
import { ContentIndex, type ContentFile } from "./content-search/content-index"
import { contentStore } from "./content-search/content-store"
import { inputIdle } from "./content-search/input-idle"
import { readStoredPlan } from "./content-search/stored-plan"
import { InkDoc } from "./ink/ink-doc"
import { ChangeStamp } from "./library/change-stamp"
import { Library, namedBytes, type FileInfo } from "./library/library-model"
import { pdfBaseName } from "./library/names"
import { FileList, settingsButton } from "./list/file-list"
import { MarkdownImport, isMarkdown } from "./list/markdown-import"
import { canImportMarkdown } from "./list/markdown-menu"
import type { NewNotebook } from "./list/ask-dialog"
import { PageList } from "./pages/page-list"
import { SettingsDialog } from "./settings/settings-dialog"
import { settingsSections } from "./settings/settings-sections"
import { deletePdfBytes, getPdfBytes, hasPdfBytes, putPdfBytes, sha256Hex } from "./storage/pdf-bytes"
import { askPersist, storageFacts } from "./storage/storage-facts"
import { deleteThumb } from "./storage/thumb-store"
import { deleteInkDoc, inkDbName, LIBRARY_DB, openStoredDoc, setStoreLog, type StoredDoc } from "./storage/yjs-stores"
import { deviceLabel } from "./diagrams/device-label"
import { DiagramSync } from "./diagrams/diagram-sync"
import { DiagramView } from "./diagrams/diagram-view"
import { HubSync } from "./sync/hub-sync"
import { LiveShare } from "./sync/live-share"
import { syncServerUrl } from "./sync/room-link"
import { countPages, openPdf, readPdfText, type OpenPdf } from "./viewer/pdf-document"
import { PdfPool } from "./viewer/pdf-pool"
import { PdfView } from "./viewer/pdf-view"
import { makeResilientPdf } from "./viewer/resilient-pdf"

// The start of the editor page. Two screens: the file list and the PDF view.
// The address "#/file/<id>" shows a PDF, so a reload opens the same PDF.
// The page syncs with the hub on the same address (sync/hub-sync.ts). In the
// Mac app the host gives the hub address, and the PDF folder link runs.

const app = document.getElementById("app") as HTMLElement
const messageBox = document.getElementById("message") as HTMLElement
let messageTimer = 0

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function message(text: string): void {
  messageBox.textContent = text
  messageBox.hidden = false
  clearTimeout(messageTimer)
  messageTimer = window.setTimeout(() => (messageBox.hidden = true), 8000)
}
messageBox.addEventListener("click", () => (messageBox.hidden = true))

const FOLDER_START_WAIT_MS = 5000
// The pause of the text reader after a few pages, so that the list and the pen stay free.
const READ_GAP_MS = 24

// The facts of a file that the text index needs.
function contentFile(file: FileInfo): ContentFile {
  return {
    id: file.id,
    sha256: file.sha256,
    pageCount: file.pageCount,
    groupId: file.groupId,
    name: file.name,
    trashed: file.trashedAt !== null,
    named: namedBytes(file),
  }
}

interface OpenView {
  fileId: string
  view: PdfView
  ink: InkDoc
  store: StoredDoc
  pdf: OpenPdf
  // What an export of this PDF reads: the live documents of the open view.
  parts: ExportParts
  pool: PdfPool
  share: LiveShare
  stopStatus: () => void
}

// WHY before the first screen: the list must not jump to another size, and
// no screen must show in the colors of another theme.
applyUiScale(loadUiScale())
// The Mac app also gets the area color, for the background of its window.
// WHY a set: the open diagram follows the theme (Q-A 2:1.5), and it lives inside boot().
const themeListeners = new Set<(scheme: "light" | "dark") => void>()
const theme = new ThemeController((name) => {
  void host()?.setWindowColor(THEMES[name].pageBg).catch(() => undefined)
  for (const listener of themeListeners) listener(THEMES[name].scheme)
})

function keeperFile(file: FileInfo): KeeperFile {
  return { id: file.id, name: file.name, sha256: file.sha256, trashed: file.trashedAt !== null }
}

// The fingerprints of the app files in the caches of the service worker.
async function serviceWorkerBuilds(): Promise<string[]> {
  if (typeof caches === "undefined") return []
  const prefix = "x-pdf-shell-"
  return (await caches.keys()).filter((key) => key.startsWith(prefix)).map((key) => key.slice(prefix.length))
}

async function boot(): Promise<void> {
  const mac = host()
  startBuildBadge(message)
  // WHY only in a build: the dev server of Vite has no service worker file.
  // WHY not in the Mac app: the app has its files on its own disk. So the Mac app never shows "update ready".
  if (!mac && import.meta.env.PROD && "serviceWorker" in navigator) {
    navigator.serviceWorker
      .register("/service-worker.js", { scope: "/" })
      .then((registration) => {
        // WHY only a mark: a waiting build must never reload the page or drop a stroke (Q-A 2:14.3).
        // The badge turns orange, and the user closes x-pdf fully and opens it again.
        const watch = watchUpdate(navigator.serviceWorker, registration, setBuildUpdate)
        watch.check()
        // WHY: a Home Screen app stays open for days. A look when it comes back finds a new build soon.
        document.addEventListener("visibilitychange", () => {
          if (document.visibilityState === "visible") watch.check()
        })
      })
      .catch((error: unknown) => message(`Offline use is off: ${errorText(error)}`))
  }
  if (!mac) await askPersist()
  const config = mac ? await mac.config() : null
  let hostState: HostState | null = mac ? await mac.state() : null
  const stateListeners = new Set<() => void>()
  mac?.onState((state) => {
    hostState = state
    for (const listener of stateListeners) listener()
  })
  // WHY first: the library store can also refuse a write (Q-A 2:8.2).
  setStoreLog((text) => clientLog.add("store", text))
  const libraryStore = await openStoredDoc(LIBRARY_DB)
  const library = new Library(libraryStore.doc)
  if (testHooks().libraryProbe) (globalThis as { __xPdfLibrary?: Library }).__xPdfLibrary = library
  const device = deviceId()
  startClientLog(config ? config.hubHttp : "", device)
  // A stylus tap on a bar button runs it at pen up, and the later click is dropped (Q-A 2:10.2).
  installPenTap((text) => clientLog.add("pen-tap", text))
  // The round button "Report a visual issue" (unit 4.11, Q-A 2:10.3). A report waits on this
  // device until the hub answers, so it is never lost (Q-A 2:10.4 line 3).
  const issueApi = new IssueApi(config ? config.hubHttp : "")
  const issueQueue = new IssueQueue(new IssueStore(), (body) => issueApi.send(body), (text) => clientLog.add("issue", text))
  const issuePanel = new IssuePanel(issueApi, issueQueue)
  new VisualIssueReporter({
    queue: issueQueue,
    sendNow: async (body) => (await issueApi.send(body)).kind === "sent",
    device: () => deviceLabel(device, host() !== null),
    theme: () => THEME_CHOICES.find((choice) => choice.value === theme.resolved)?.label ?? theme.resolved,
    log: (text) => clientLog.add("issue", text),
  }).start()
  // The buttons that Settings, Toolbar hides. One list for this device.
  let hiddenButtons: ReadonlySet<ToolbarButtonId> = loadHiddenButtons()
  let toolbarOrder = loadToolbarOrder()
  // Scribble to erase (Q-A 24.3 line 7): the switch of Settings, per device.
  let scribbleErase = loadScribbleErase()
  let current: OpenView | null = null
  let routeToken = 0
  // A PDF that the user tapped while its bytes were not here yet.
  let pendingOpen: string | null = null
  // The open diagram (unit 4.8). Only one of `current` and this is set.
  let currentDiagram: DiagramView | null = null
  // A line of the content search that the user tapped (unit 4.13). The PDF view takes it when it opens.
  let pendingSearch: { fileId: string; query: string; view: number } | null = null
  // The text index of this device (unit 4.13). It is made after the hub, because it asks the hub for bytes.
  let content: ContentIndex | null = null

  const hub = await HubSync.start(
    library,
    {
      bytesChanged: (fileId) => {
        list.render()
        folder?.request()
        keeper?.touch(fileId)
        figureKeeper?.touch(fileId)
        void content?.update()
        current?.view.bytesArrived()
        const file = pendingOpen ? library.file(pendingOpen) : null
        if (file && hub.hasBytes(file.sha256) && !current) {
          pendingOpen = null
          location.hash = `#/file/${file.id}`
        }
      },
      fileGone: (fileId) => {
        forgetViewPrefs(fileId)
        if (pendingOpen === fileId) pendingOpen = null
        if (current?.fileId === fileId) {
          message("This PDF was deleted on another device.")
          location.hash = "#/"
        }
      },
      inkChanged: (fileId) => {
        keeper?.touch(fileId)
        figureKeeper?.touch(fileId)
        // WHY: another device can delete or add a page, and the text search must follow.
        content?.planChanged(fileId)
      },
      message,
    },
    config ? { serverUrl: config.hubWs, filesBase: config.hubHttp } : { serverUrl: syncServerUrl(location) },
  )
  // The oc2 diagrams of the Macs (unit 4.8). A failure here must not stop the PDFs.
  let diagrams: DiagramSync | null = null
  try {
    diagrams = await DiagramSync.start({
      link: config ? { serverUrl: config.hubWs, filesBase: config.hubHttp } : { serverUrl: syncServerUrl(location) },
      device: deviceLabel(device, host() !== null),
    })
  } catch (error) {
    message(`Diagrams are off: ${errorText(error)}`)
  }
  themeListeners.add((scheme) => currentDiagram?.setTheme(scheme))
  // WHY: after a sleep of the iPad or a change of the Wi-Fi, wait for no backoff.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      hub.reconnectNow()
      diagrams?.reconnectNow()
    }
  })
  window.addEventListener("online", () => {
    hub.reconnectNow()
    diagrams?.reconnectNow()
  })

  // The date of the last change of each PDF (Q-A 7.5).
  const stamps = new ChangeStamp((fileId, time) => library.markChanged(fileId, time), {
    now: () => Date.now(),
    later: (ms, run) => {
      const timer = window.setTimeout(run, ms)
      return () => clearTimeout(timer)
    },
  })

  // Checks a PDF and keeps its bytes on this device.
  async function storeBytes(bytes: Uint8Array): Promise<StoredBytes> {
    const pageCount = await countPages(bytes)
    const sha256 = await sha256Hex(bytes)
    hub.beginAdd(sha256)
    let stored = false
    try {
      if (!(await hasPdfBytes(sha256))) await putPdfBytes(sha256, bytes)
      stored = true
    } catch (error) {
      hub.endAdd(sha256, false)
      throw error
    }
    let finished = false
    const finish = (): void => {
      if (finished) return
      finished = true
      hub.endAdd(sha256, stored)
    }
    return { sha256, size: bytes.length, pageCount, finish }
  }

  async function addFiles(files: File[], groupId: string | null): Promise<void> {
    for (const file of files) {
      if (file.type !== "application/pdf" && !/\.pdf$/i.test(file.name)) {
        message(`"${file.name}" is not a PDF.`)
        continue
      }
      try {
        const stored = await storeBytes(new Uint8Array(await file.arrayBuffer()))
        stored.finish()
        library.addFile({ name: pdfBaseName(file.name), sha256: stored.sha256, size: stored.size, pageCount: stored.pageCount, groupId })
      } catch (error) {
        message(`"${file.name}" was not added: ${errorText(error)}`)
      }
    }
  }

  const markdown = mac && canImportMarkdown(mac) ? new MarkdownImport({
    host: mac,
    busy: (text) => list.importing(text),
    message,
    add: async (name, bytes, groupId) => {
      const stored = await storeBytes(bytes)
      stored.finish()
      library.addFile({ name: pdfBaseName(name), sha256: stored.sha256, size: stored.size, pageCount: stored.pageCount, groupId })
    },
  }) : null

  // A notebook is a real 1-page PDF. It enters the library like "Add PDF" does.
  async function addNotebook(notebook: NewNotebook, groupId: string | null): Promise<void> {
    const name = pdfBaseName(notebook.name.trim()) || "Notebook"
    try {
      const stored = await storeBytes(await makeNotebookPdf(notebook.kind))
      stored.finish()
      library.addFile({ name, sha256: stored.sha256, size: stored.size, pageCount: stored.pageCount, groupId, notebook: notebook.kind })
    } catch (error) {
      message(`The notebook "${name}" was not made: ${errorText(error)}`)
    }
  }

  async function emptyTrash(): Promise<void> {
    const { fileIds, unusedSha256 } = library.emptyTrash()
    for (const id of fileIds) {
      forgetViewPrefs(id)
      await deleteInkDoc(id)
    }
    for (const sha of unusedSha256) {
      hub.forgetBytes(sha)
      await deletePdfBytes(sha)
      await deleteThumb(sha).catch(() => undefined)
    }
  }

  // The PDF folder of the Mac (P17). None on the iPads.
  const folder = mac
    ? new FolderLink({
        host: mac,
        library,
        hasBytes: (sha256) => hub.hasBytes(sha256),
        readBytes: getPdfBytes,
        storeBytes,
        message,
      })
    : null

  // The figure folder of a Mac (unit 4.14). None on the iPads. It scans only while the setting names a folder.
  const figures = canLinkFigures(mac)
    ? new FigureLink({
        host: mac,
        library,
        enabled: () => (hostState?.settings.figureFolder ?? "") !== "",
        storeBytes,
        message,
        changed: (fileIds) => fileIds.forEach((fileId) => figureKeeper?.touch(fileId)),
      })
    : null
  if (figures) {
    let figureFolder = hostState?.settings.figureFolder ?? ""
    stateListeners.add(() => {
      const next = hostState?.settings.figureFolder ?? ""
      if (next === figureFolder) return
      figureFolder = next
      figures.request(0)
    })
  }

  const exporter = new Exporter({
    host: mac,
    loadBytes: getPdfBytes,
    file: (fileId) => library.file(fileId),
    pdfPath: (fileId) => folder?.pathOfFile(fileId) ?? null,
  })

  // Keep ink copies (Q-A 12.5 line 5): only in the Mac app, which has the folder.
  const keeper =
    mac && folder
      ? new InkCopyKeeper({
          enabled: () => hostState?.settings.keepInkCopies === true,
          file: (fileId) => {
            const file = library.file(fileId)
            // WHY: a figure writes a PNG copy, not a PDF copy (see the figure copy keeper below).
            return file && file.figure === null ? keeperFile(file) : null
          },
          files: () => library.pdfFiles().map(keeperFile),
          hasBytes: (sha256) => hub.hasBytes(sha256),
          // WHY the open view first: it holds the newest ink of its PDF.
          build: (file) =>
            current?.fileId === file.id
              ? Promise.resolve(hasChanges(current.store.doc) ? exportPdfBytes(current.parts, getPdfBytes) : null)
              : withStoredFile(file, getPdfBytes, (parts) => (hasChanges(parts.doc) ? exportPdfBytes(parts, getPdfBytes) : Promise.resolve(null))),
          pdfPath: (fileId) => folder.pathOfFile(fileId),
          write: (pdfPath, bytes) => mac.writeInkCopy(pdfPath, bytes),
          message,
        })
      : null
  if (keeper) {
    let keeping = hostState?.settings.keepInkCopies === true
    stateListeners.add(() => {
      const next = hostState?.settings.keepInkCopies === true
      if (next === keeping) return
      keeping = next
      if (next) keeper.sweep()
      else keeper.clear()
    })
  }

  // The "(ink).png" copies of the figures (unit 4.14). Only a Mac with a figure folder writes them.
  // WHY the same keeper class as the PDF copies: the same wait of 5 seconds, one write at a time and one
  // message for each file (Q-A 2:16.3 line 2). A figure that never had ink gets no copy.
  const figureFolderPath = (): string => hostState?.settings.figureFolder ?? ""
  const readFigure = mac?.readFigureFile?.bind(mac)
  const writeFigure = mac?.writeFigureCopy?.bind(mac)
  const figureCopy = (fileId: string, always: boolean): Promise<Uint8Array | null> => {
    const file = library.file(fileId)
    if (!file || file.figure === null || !readFigure) return Promise.resolve(null)
    return figureCopyBytes(
      { id: file.id, sha256: file.sha256, figure: file.figure },
      {
        readPng: readFigure,
        loadBytes: getPdfBytes,
        open: (id) => (current?.fileId === id ? { doc: current.store.doc, ink: current.ink, pageList: current.parts.pageList } : null),
      },
      always,
    )
  }
  const figureKeeper =
    figures && readFigure && writeFigure
      ? new InkCopyKeeper({
          enabled: () => figureFolderPath() !== "",
          file: (fileId) => {
            const file = library.file(fileId)
            return file?.figure != null && inFigureFolder(file.figure, figureFolderPath()) ? keeperFile(file) : null
          },
          files: () => library.figures().filter((file) => file.figure !== null && inFigureFolder(file.figure, figureFolderPath())).map(keeperFile),
          hasBytes: (sha256) => hub.hasBytes(sha256),
          build: (file) => figureCopy(file.id, false),
          pdfPath: (fileId) => library.file(fileId)?.figure ?? null,
          write: writeFigure,
          message,
        })
      : null
  // Export of a figure writes the PNG copy at once, and no PDF (Q-A 2:16.3 line 2). An iPad has no figure
  // folder, so there Export keeps the PDF of the one page.
  const exportsPng = (fileId: string): boolean => library.file(fileId)?.figure != null && writeFigure !== undefined
  async function exportFigure(fileId: string): Promise<ExportOutcome> {
    const file = library.file(fileId)
    if (!file || file.figure === null || !writeFigure) return { ok: false, text: "This figure is not in the library." }
    if (!inFigureFolder(file.figure, figureFolderPath())) return { ok: false, text: `"${file.name}" is not in the figure folder of this Mac. The copy is not written.` }
    try {
      const bytes = await figureCopy(fileId, true)
      if (!bytes) return { ok: false, text: `x-pdf could not read the figure "${file.name}".` }
      const copy = await writeFigure(file.figure, bytes)
      return { ok: true, text: `Saved "${copy.slice(copy.lastIndexOf("/") + 1)}" in the figure folder.` }
    } catch (error) {
      return { ok: false, text: `x-pdf could not write the copy of "${file.name}": ${errorText(error)}` }
    }
  }
  const runExport = (fileId: string, parts?: ExportParts): Promise<ExportOutcome> => (exportsPng(fileId) ? exportFigure(fileId) : exporter.run(fileId, parts))

  const settings = new SettingsDialog(() =>
    settingsSections({
      status: hub.status,
      uiScale: {
        get: loadUiScale,
        set: (scale) => {
          saveUiScale(scale)
          applyUiScale(scale)
        },
      },
      theme: { get: () => theme.value, set: (choice) => theme.set(choice) },
      scribble: {
        get: () => scribbleErase,
        set: (on) => {
          scribbleErase = on
          saveScribbleErase(on)
        },
      },
      issues: issuePanel,
      toolbar: {
        floating: { get: loadFloatingPrefs, set: (prefs) => { saveFloatingPrefs(prefs); current?.view.setFloating(prefs); currentDiagram?.setFloating(prefs) } },
        order: () => toolbarOrder,
        setOrder: (order) => { toolbarOrder = order; saveToolbarOrder(order); current?.view.setToolbarOrder(order); currentDiagram?.setToolbarOrder(order) },
        get: () => hiddenButtons,
        set: (hidden) => {
          hiddenButtons = hidden
          saveHiddenButtons(hidden)
          current?.view.setHiddenButtons(hidden)
          currentDiagram?.setHiddenButtons(hidden)
        },
      },
      storage: storageFacts,
      buildIds: () => (mac ? Promise.resolve(null) : serviceWorkerBuilds()),
      mac:
        mac && config && folder
          ? {
              host: mac,
              config,
              state: () => hostState as HostState,
              onState: (listener) => {
                stateListeners.add(listener)
                return () => stateListeners.delete(listener)
              },
              folder,
              figures,
            }
          : null,
    }),
  )

  function reveal(path: string): void {
    mac?.showInFinder(path).catch((error: unknown) => message(`Finder did not show the file: ${errorText(error)}`))
  }

  // The "Export" item of a file row. The answer shows in the message line.
  async function exportFromList(fileId: string): Promise<void> {
    message("Exporting...")
    const outcome = await runExport(fileId)
    if (outcome.text !== "") message(outcome.text)
    else messageBox.hidden = true
  }

  // The text of every PDF for the content search of the list (unit 4.13, Q-A 2:18.3). It reads in the
  // background, one PDF at a time, and waits while a PDF or a diagram is open.
  // WHY the quiet moment: the reader must not compete with the list, the pen or a check (Q-A 2:18.3 line 3).
  // It reads only when nobody touched the screen for a second, and not while the page is hidden.
  const sleep = (ms: number): Promise<void> => new Promise((resolve) => window.setTimeout(resolve, ms))
  const quiet = inputIdle({ now: () => Date.now(), wait: sleep, hidden: () => document.hidden })
  for (const type of ["pointerdown", "pointermove", "keydown", "wheel", "touchstart"]) window.addEventListener(type, () => quiet.touch(), { capture: true, passive: true })
  // WHY content.pageGap: it also waits while a PDF or a diagram is open (content-index.ts).
  const pageGap = async (): Promise<void> => {
    await sleep(READ_GAP_MS)
    await (content ? content.pageGap() : quiet.idle())
  }
  const index = new ContentIndex({
    store: contentStore,
    files: () => library.pdfFiles().map(contentFile),
    hasBytes: (sha256) => hub.hasBytes(sha256),
    readText: async (sha256) => {
      const bytes = await getPdfBytes(sha256)
      return bytes ? readPdfText(bytes, pageGap) : null
    },
    readPlan: readStoredPlan,
    wait: sleep,
    idle: () => quiet.idle(),
  })
  content = index
  library.doc.on("update", () => void index.update())

  const list = new FileList(library, {
    open: (fileId) => (location.hash = `#/file/${fileId}`),
    openAt: (fileId, query, view) => {
      pendingSearch = { fileId, query, view }
      location.hash = `#/file/${fileId}`
    },
    content: index,
    addFiles: (files, groupId) => void addFiles(files, groupId),
    addNotebook: (notebook, groupId) => void addNotebook(notebook, groupId),
    exportFile: (fileId) => void exportFromList(fileId),
    emptyTrash,
    message,
    hasBytes: (sha256) => hub.hasBytes(sha256),
    readBytes: getPdfBytes,
    openSettings: () => settings.open(),
    ...(markdown ? { importMarkdown: () => void markdown.choose(list.selectedGroup()) } : {}),
    ...(diagrams ? { diagrams: { sync: diagrams, open: (key: string) => (location.hash = `#/diagram/${encodeURIComponent(key)}`) } } : {}),
    ...(mac && folder
      ? {
          showInFinder: {
            file: (fileId: string) => reveal(folder.pathOfFile(fileId) ?? ""),
            group: (groupId: string) => reveal(folder.pathOfGroup(groupId)),
          },
        }
      : {}),
  })
  list.showStatus(hub.status.element().element)

  async function closeDiagram(): Promise<void> {
    const open = currentDiagram
    currentDiagram = null
    if (!open) return
    // WHY first: the save on leave needs the editor and the draft (Q-A 2:1.5 line 2).
    await open.destroy()
    open.element.remove()
  }

  async function showDiagram(key: string, token: number): Promise<void> {
    if (!diagrams || !diagrams.entry(key)) {
      message("This diagram is not in the list.")
      if (token === routeToken) location.hash = "#/"
      return
    }
    const view = new DiagramView({
      key,
      sync: diagrams,
      theme: () => THEMES[theme.resolved].scheme,
      onBack: () => (location.hash = "#/"),
      message,
      tools: loadToolPrefs(),
      hiddenButtons,
      toolbarOrder,
      pins: library,
      status: hub.status.element(true),
      settingsButton: settingsButton(() => settings.open()),
      scribbleErase: () => scribbleErase,
    })
    currentDiagram = view
    list.element.hidden = true
    content?.setActive(false)
    // WHY here: the diagram is in the list now. A key that did not open stays out of Recent (Q-A 2:8.7 line 1).
    list.openedDiagram(key)
    app.append(view.element)
    document.title = `${diagrams.entry(key)?.title ?? "Diagram"} - x-pdf`
    await view.start().catch((error: unknown) => message(`The diagram did not open: ${errorText(error)}`))
  }

  async function closeView(): Promise<void> {
    await closeDiagram()
    const open = current
    current = null
    if (!open) return
    open.share.destroy()
    open.stopStatus()
    open.view.destroy()
    open.view.element.remove()
    open.pool.destroy()
    open.ink.destroy()
    await hub.unlinkOpenFile()
    await open.store.close()
    await open.pdf.destroy()
    // WHY: the user may have deleted, added or moved pages. The text search reads the page list again.
    content?.planChanged(open.fileId)
  }

  async function showFile(fileId: string, token: number): Promise<void> {
    const file = library.file(fileId)
    if (!file || file.trashedAt !== null) {
      message("This PDF is not in the library.")
      location.hash = "#/"
      return
    }
    if (!hub.hasBytes(file.sha256)) {
      pendingOpen = fileId
      hub.wantBytes(fileId)
      message(hub.online ? `"${file.name}" is downloading. It opens when the download ends.` : `"${file.name}" is not on this device yet. It downloads when this device reaches the hub on the home Wi-Fi.`)
      if (token === routeToken) location.hash = "#/"
      return
    }
    let pdf: OpenPdf | null = null
    let store: StoredDoc | null = null
    try {
      const bytes = await getPdfBytes(file.sha256)
      if (!bytes) throw new Error("the PDF file is not on this device")
      // WHY the wrapper: a hung render or a failed worker opens the PDF again
      // from the bytes of this device (resilient-pdf.ts).
      pdf = makeResilientPdf(await openPdf(bytes), {
        reopen: async () => {
          const again = await getPdfBytes(file.sha256)
          if (!again) throw new Error("the PDF file is not on this device")
          return openPdf(again)
        },
        log: (kind, text) => clientLog.add(kind, text),
      })
      store = await openStoredDoc(inkDbName(fileId))
    } catch (error) {
      if (store) await store.close()
      if (pdf) await pdf.destroy()
      message(`"${file.name}" did not open: ${errorText(error)}`)
      if (token === routeToken) location.hash = "#/"
      return
    }
    if (token !== routeToken) {
      await store.close()
      await pdf.destroy()
      return
    }
    const ink = new InkDoc(store.doc, pdf.pageCount)
    const pageList = new PageList(ink, pdf.sizes, file.sha256)
    const pool = new PdfPool(file.sha256, pdf, getPdfBytes)
    // WHY: the file entry names the PDFs of joined pages, so every device
    // keeps their bytes (Q-A 10.2). This also repairs an entry that lacks them.
    const keepSources = (): void => library.addSources(fileId, pageList.sources())
    keepSources()
    const stopSources = pageList.onChange(keepSources)
    // WHY the document and not the view: Keep ink copies also follows a change
    // that another device sends while this PDF is open.
    const touchCopy = (): void => {
      keeper?.touch(fileId)
      figureKeeper?.touch(fileId)
    }
    const doc = store.doc
    doc.on("update", touchCopy)
    const parts: ExportParts = { ownSha256: file.sha256, ink, pageList, outline: () => pdf.outline() }
    const status = hub.status.element(true)
    const view = new PdfView({
      fileId,
      title: file.name,
      ink,
      pageList,
      pool,
      device,
      tools: loadToolPrefs(),
      viewState: loadViewState(),
      hiddenButtons,
      toolbarOrder,
      scribbleErase: () => scribbleErase,
      pins: library,
      statusElement: status.element,
      settingsButton: settingsButton(() => settings.open()),
      outline: () => pdf.outline(),
      candidates: () =>
        library
          .pdfFiles()
          .filter((other) => other.id !== fileId && other.trashedAt === null)
          .sort((a, b) => a.name.localeCompare(b.name))
          .map((other) => ({ id: other.id, name: other.name, sha256: other.sha256, pageCount: other.pageCount, onDevice: hub.hasBytes(other.sha256) })),
      keepSource: (sha256) => library.addSources(fileId, [sha256]),
      savePicture: async (bytes) => {
        const sha256 = await sha256Hex(bytes)
        hub.beginAdd(sha256)
        try {
          await putPdfBytes(sha256, bytes)
          if (!library.file(fileId)) throw new Error("The PDF no longer exists.")
          hub.endAdd(sha256, true)
          library.addPictures(fileId, [sha256])
          return sha256
        } catch (error) {
          hub.endAdd(sha256, false)
          throw error
        }
      },
      endPageKind: file.notebook ?? "blank",
      exporter: {
        run: () => runExport(fileId, parts),
        get busy() {
          return exporter.busy
        },
        onBusy: (listener) => exporter.onBusy(listener),
        figure: exportsPng(fileId),
      },
      // WHY: a figure is one page at the size of its PNG. The page tools stay off (Q-A 2:16.3 line 1).
      fixedPages: file.figure !== null,
      onBack: () => (location.hash = "#/"),
      onError: message,
      onViewState: saveViewState,
      onInkChange: () => stamps.record(fileId),
    })
    list.element.hidden = true
    // WHY: the text reader must not slow the pen. It waits until the list shows again (Q-A 2:18.3 line 3).
    content?.setActive(false)
    // WHY here: the PDF is open now. A PDF that did not open stays out of Recent.
    list.opened(fileId)
    app.append(view.element)
    view.start()
    // A tap on a line of the content search: show the page and the word (Q-A 2:18.2 line 3).
    if (pendingSearch?.fileId === fileId) {
      const search = pendingSearch
      pendingSearch = null
      view.showSearch(search.query, search.view)
    }
    document.title = `${file.name} - x-pdf`
    const link = hub.linkOpenFile(fileId, store.doc)
    const share = new LiveShare(link.awareness, view.liveStroke, ink, () => view.repaintLive())
    view.setRemoteLive(share)
    current = { fileId, view, ink, store, pdf, parts, pool, share, stopStatus: () => (status.stop(), stopSources(), doc.off("update", touchCopy)) }
  }

  async function route(): Promise<void> {
    const token = ++routeToken
    const match = /^#\/file\/([0-9a-f]+)$/.exec(location.hash)
    const diagramMatch = /^#\/diagram\/(.+)$/.exec(location.hash)
    if (current && current.fileId === match?.[1]) return
    await closeView()
    if (token !== routeToken) return
    if (diagramMatch?.[1]) {
      let key = ""
      try {
        key = decodeURIComponent(diagramMatch[1])
      } catch {
        key = ""
      }
      await showDiagram(key, token)
      return
    }
    if (match?.[1]) {
      await showFile(match[1], token)
      return
    }
    pendingSearch = null
    list.element.hidden = false
    content?.setActive(true)
    document.title = "x-pdf"
    list.render()
  }

  app.append(list.element)
  window.addEventListener("hashchange", () => void route())

  // A PDF dragged onto the window goes into the selected group (Q-A 5.3 line 7).
  window.addEventListener("dragover", (event) => {
    if (event.dataTransfer?.types.includes("Files")) event.preventDefault()
  })
  window.addEventListener("drop", (event) => {
    const files = [...(event.dataTransfer?.files ?? [])]
    if (files.length === 0) return
    event.preventDefault()
    const group = list.selectedGroup()
    const pdfs = files.filter((file) => !markdown || !isMarkdown(file.name))
    for (const file of files) if (markdown && isMarkdown(file.name)) void markdown.drop(file, group)
    if (pdfs.length) void addFiles(pdfs, group)
  })
  // WHY: Safari on the Mac zooms the whole page on a trackpad pinch.
  document.addEventListener("gesturestart", (event) => event.preventDefault())

  mac?.onCommand((command) => {
    // WHY: the Edit menu of the Mac app owns Cmd+Z. An open diagram takes it first.
    if (command.kind === "undo") (currentDiagram ?? current?.view)?.undo()
    else if (command.kind === "redo") (currentDiagram ?? current?.view)?.redo()
    else if (command.kind === "settings") settings.open()
    else if (command.kind === "import-markdown") void markdown?.choose(list.selectedGroup())
    else if (command.kind === "open-files") {
      const files = command.files.map((item) => new File([item.bytes as Uint8Array<ArrayBuffer>], item.name, { type: "application/pdf" }))
      void addFiles(files, list.selectedGroup())
    }
  })

  await route()
  document.body.dataset["ready"] = "1"
  // WHY after the first screen: the reader works in the background and must not delay the list.
  void index.start()

  // WHY wait for the first sync of the library (or a short time offline):
  // a new Mac must see the PDFs of the hub first. Else the link adds the
  // files of its folder as new PDFs next to the same PDFs from the hub.
  if (folder) void hub.librarySynced(FOLDER_START_WAIT_MS).then(() => folder.start())
  if (figures) void hub.librarySynced(FOLDER_START_WAIT_MS).then(() => figures.start())
}

boot().catch((error: unknown) => {
  app.textContent = `x-pdf did not start: ${errorText(error)}. The storage of this browser can be off or full.`
})
