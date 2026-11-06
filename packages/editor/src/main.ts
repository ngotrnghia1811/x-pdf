import "./style.css"
import { deviceId, forgetViewPrefs, loadToolPrefs } from "./app/prefs"
import { InkDoc } from "./ink/ink-doc"
import { Library } from "./library/library-model"
import { pdfBaseName } from "./library/names"
import { FileList } from "./list/file-list"
import { deletePdfBytes, getPdfBytes, hasPdfBytes, putPdfBytes, sha256Hex } from "./storage/pdf-bytes"
import { askPersist, storageLine } from "./storage/storage-line"
import { deleteInkDoc, inkDbName, LIBRARY_DB, openStoredDoc, type StoredDoc } from "./storage/yjs-stores"
import { HubSync } from "./sync/hub-sync"
import { LiveShare } from "./sync/live-share"
import { syncServerUrl } from "./sync/room-link"
import { countPages, openPdf, type OpenPdf } from "./viewer/pdf-document"
import { PdfView } from "./viewer/pdf-view"

// The start of the editor page. Two screens: the file list and the PDF view.
// The address "#/file/<id>" shows a PDF, so a reload opens the same PDF.
// The page syncs with the hub on the same address (sync/hub-sync.ts).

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

interface OpenView {
  fileId: string
  view: PdfView
  ink: InkDoc
  store: StoredDoc
  pdf: OpenPdf
  share: LiveShare
  stopStatus: () => void
}

async function boot(): Promise<void> {
  // WHY only in a build: the dev server of Vite has no service worker file.
  if (import.meta.env.PROD && "serviceWorker" in navigator) {
    navigator.serviceWorker.register("/service-worker.js", { scope: "/" }).catch((error: unknown) => message(`Offline use is off: ${errorText(error)}`))
  }
  await askPersist()
  const libraryStore = await openStoredDoc(LIBRARY_DB)
  const library = new Library(libraryStore.doc)
  const device = deviceId()
  let current: OpenView | null = null
  let routeToken = 0
  // A PDF that the user tapped while its bytes were not here yet.
  let pendingOpen: string | null = null

  const hub = await HubSync.start(
    library,
    {
      bytesChanged: () => {
        list.render()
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
      message,
    },
    { serverUrl: syncServerUrl(location) },
  )
  // WHY: after a sleep of the iPad or a change of the Wi-Fi, wait for no backoff.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") hub.reconnectNow()
  })
  window.addEventListener("online", () => hub.reconnectNow())

  const refreshStorage = (): void => {
    void storageLine().then((line) => (list.storageLine.textContent = line))
  }

  async function addFiles(files: File[], groupId: string | null): Promise<void> {
    for (const file of files) {
      if (file.type !== "application/pdf" && !/\.pdf$/i.test(file.name)) {
        message(`"${file.name}" is not a PDF.`)
        continue
      }
      try {
        const bytes = new Uint8Array(await file.arrayBuffer())
        const pageCount = await countPages(bytes)
        const sha256 = await sha256Hex(bytes)
        hub.beginAdd(sha256)
        let stored = false
        try {
          if (!(await hasPdfBytes(sha256))) await putPdfBytes(sha256, bytes)
          stored = true
        } finally {
          hub.endAdd(sha256, stored)
        }
        library.addFile({ name: pdfBaseName(file.name), sha256, size: bytes.length, pageCount, groupId })
      } catch (error) {
        message(`"${file.name}" was not added: ${errorText(error)}`)
      }
    }
    refreshStorage()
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
    }
    refreshStorage()
  }

  const list = new FileList(library, {
    open: (fileId) => (location.hash = `#/file/${fileId}`),
    addFiles: (files, groupId) => void addFiles(files, groupId),
    emptyTrash,
    message,
    hasBytes: (sha256) => hub.hasBytes(sha256),
  })
  list.showStatus(hub.status.element().element)

  async function closeView(): Promise<void> {
    const open = current
    current = null
    if (!open) return
    open.share.destroy()
    open.stopStatus()
    open.view.destroy()
    open.view.element.remove()
    open.ink.destroy()
    await hub.unlinkOpenFile()
    await open.store.close()
    await open.pdf.destroy()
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
      pdf = await openPdf(bytes)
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
    const status = hub.status.element()
    const view = new PdfView({
      fileId,
      title: file.name,
      pdf,
      ink,
      device,
      tools: loadToolPrefs(),
      statusElement: status.element,
      onBack: () => (location.hash = "#/"),
      onError: message,
    })
    list.element.hidden = true
    app.append(view.element)
    view.start()
    document.title = `${file.name} - x-pdf`
    const link = hub.linkOpenFile(fileId, store.doc)
    const share = new LiveShare(link.awareness, view.liveStroke, ink, () => view.repaintLive())
    view.setRemoteLive(share)
    current = { fileId, view, ink, store, pdf, share, stopStatus: status.stop }
  }

  async function route(): Promise<void> {
    const token = ++routeToken
    const match = /^#\/file\/([0-9a-f]+)$/.exec(location.hash)
    if (current && current.fileId === match?.[1]) return
    await closeView()
    if (token !== routeToken) return
    if (match?.[1]) {
      await showFile(match[1], token)
      return
    }
    list.element.hidden = false
    document.title = "x-pdf"
    list.render()
    refreshStorage()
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
    void addFiles(files, list.selectedGroup())
  })
  // WHY: Safari on the Mac zooms the whole page on a trackpad pinch.
  document.addEventListener("gesturestart", (event) => event.preventDefault())

  await route()
  document.body.dataset["ready"] = "1"
}

boot().catch((error: unknown) => {
  app.textContent = `x-pdf did not start: ${errorText(error)}. The storage of this browser can be off or full.`
})
