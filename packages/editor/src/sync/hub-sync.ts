import type * as Y from "yjs"
import type { FileInfo, Library } from "../library/library-model"
import { deletePdfBytes, getPdfBytes, listPdfKeys, putPdfBytes, sha256Hex } from "../storage/pdf-bytes"
import { deleteInkDoc, inkDbName, listInkIds, openStoredDoc } from "../storage/yjs-stores"
import { RoomLink, type LinkOptions } from "./room-link"
import { SyncStatus, syncState } from "./sync-status"

// The sync of this device with the hub (Q-A 1.5, Q-A 1.6).
//
// - The library room stays linked all the time.
// - The open PDF has its own link (linkOpenFile), with the live stroke.
// - Full copy: after each sync of the library, the device syncs the ink room
//   of every PDF, and downloads or uploads the bytes that one side lacks.
//   After that it syncs only what changed. The hub tells what changed in its
//   awareness state in the library room (packages/hub/src/sync-hub.ts).
// - WHY the limits (2 ink rooms and 1 file at a time): the iPad mini 5 must
//   stay smooth while it draws.
// - Local cleanup: after a sync of the library, the device deletes the ink
//   and the bytes that no library entry names (Empty Trash on another device).
//   The library holds the merged entries of this device and the hub then, so
//   an entry that only this device knows is never lost.
// - An entry names its own bytes and its sources: the bytes of the other PDFs
//   whose pages it uses (unit 1.5). The device keeps and syncs both.

const INK_ROOMS_AT_ONCE = 2
const ROOM_SYNC_TIMEOUT_MS = 20_000

export interface HubSyncEvents {
  // The bytes of a PDF arrived on this device.
  bytesChanged(fileId: string): void
  // A PDF left the library (Empty Trash on this or another device).
  fileGone(fileId: string): void
  // The ink or the page list of a PDF that is not open changed on this
  // device, because a change of another device arrived. Keep ink copies reads it.
  inkChanged(fileId: string): void
  message(text: string): void
}

interface HubSignal {
  boot: string
  ink: Record<string, number>
  files: number
}

function readSignal(states: Map<number, Record<string, unknown>>): HubSignal | null {
  for (const state of states.values()) {
    const hub = state["hub"] as Partial<HubSignal> | undefined
    if (hub && typeof hub.boot === "string" && typeof hub.files === "number" && typeof hub.ink === "object" && hub.ink !== null) return hub as HubSignal
  }
  return null
}

// The bytes that an entry names: its own PDF and its sources.
function namedBytes(file: FileInfo): string[] {
  return [file.sha256, ...file.sources]
}

function reason(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export class HubSync {
  readonly status = new SyncStatus()
  private readonly libraryLink: RoomLink
  private readonly localBytes: Set<string>
  // The SHA-256 of a PDF that this device adds now. WHY: its bytes go into
  // IndexedDB before its entry enters the library.
  private readonly adding = new Set<string>()
  private open: { fileId: string; link: RoomLink; stop: () => void } | null = null
  private readonly inkQueue = new Set<string>()
  private readonly inkRunning = new Set<string>()
  private readonly bytesQueue = new Set<string>()
  private bytesRunning = false
  // The hub change count of each ink room that this device synced.
  private readonly seen = new Map<string, number>()
  private hubFiles = -1
  private wasSynced = false
  private sweepTimer: ReturnType<typeof setTimeout> | null = null
  // WHY: one message for each failed file, not one for each try.
  private readonly reported = new Set<string>()

  private constructor(
    private readonly library: Library,
    private readonly events: HubSyncEvents,
    private readonly options: LinkOptions,
    localBytes: string[],
  ) {
    this.localBytes = new Set(localBytes)
    this.libraryLink = new RoomLink(library.doc, "library", options)
    this.libraryLink.onChange(() => this.onLibraryLink())
    this.libraryLink.awareness.on("change", () => this.onSignal())
    const files = library.doc.getMap<Y.Map<unknown>>("files")
    files.observeDeep((events: Y.YEvent<Y.AbstractType<unknown>>[]) => {
      for (const event of events) {
        if (event.target === files) {
          for (const [fileId, change] of (event as Y.YMapEvent<unknown>).changes.keys) {
            if (change.action === "add") {
              this.inkQueue.add(fileId)
              this.bytesQueue.add(fileId)
            } else if (change.action === "delete") {
              this.events.fileGone(fileId)
              this.scheduleSweep()
            }
          }
        } else if ((event as Y.YMapEvent<unknown>).keysChanged?.has("sha256") || (event as Y.YMapEvent<unknown>).keysChanged?.has("sources")) {
          // WHY: the PDF folder of a Mac can give an entry new bytes (unit 1.3).
          // A joined page can name the bytes of another PDF (unit 1.5).
          const fileId = event.path[0]
          if (typeof fileId === "string") {
            this.bytesQueue.add(fileId)
            this.scheduleSweep()
          }
        }
      }
      this.pump()
    })
    this.update()
  }

  static async start(library: Library, events: HubSyncEvents, options: LinkOptions): Promise<HubSync> {
    return new HubSync(library, events, options, await listPdfKeys())
  }

  hasBytes(sha256: string): boolean {
    return this.localBytes.has(sha256)
  }

  // Call before the bytes of a new PDF go into IndexedDB. Call endAdd right
  // before its entry enters the library, with no await between them.
  beginAdd(sha256: string): void {
    this.adding.add(sha256)
  }

  endAdd(sha256: string, stored: boolean): void {
    this.adding.delete(sha256)
    if (stored) this.localBytes.add(sha256)
  }

  forgetBytes(sha256: string): void {
    this.localBytes.delete(sha256)
  }

  // Puts the download of a PDF first, for a tap on a row that says Downloading.
  wantBytes(fileId: string): void {
    this.bytesQueue.delete(fileId)
    const rest = [...this.bytesQueue]
    this.bytesQueue.clear()
    this.bytesQueue.add(fileId)
    for (const id of rest) this.bytesQueue.add(id)
    this.pump()
  }

  linkOpenFile(fileId: string, doc: Y.Doc): RoomLink {
    const link = new RoomLink(doc, `ink-${fileId}`, this.options)
    const stop = link.onChange(() => this.update())
    this.open = { fileId, link, stop }
    this.inkQueue.delete(fileId)
    this.update()
    return link
  }

  async unlinkOpenFile(): Promise<void> {
    const open = this.open
    if (!open) return
    this.open = null
    open.stop()
    await open.link.destroy()
    this.update()
  }

  get online(): boolean {
    return this.libraryLink.connected
  }

  // True when the library synced with the hub within `ms`.
  librarySynced(ms: number): Promise<boolean> {
    return this.libraryLink.whenSynced(ms)
  }

  reconnectNow(): void {
    this.libraryLink.reconnectNow()
    this.open?.link.reconnectNow()
  }

  private onLibraryLink(): void {
    const synced = this.libraryLink.synced
    if (synced && !this.wasSynced) this.fullPass()
    this.wasSynced = synced
    this.update()
  }

  private fullPass(): void {
    this.seen.clear()
    for (const file of this.library.allFiles()) {
      if (file.id !== this.open?.fileId) this.inkQueue.add(file.id)
      this.bytesQueue.add(file.id)
    }
    this.scheduleSweep()
    this.pump()
  }

  private onSignal(): void {
    const signal = readSignal(this.libraryLink.awareness.getStates() as Map<number, Record<string, unknown>>)
    if (!signal) return
    for (const file of this.library.allFiles()) {
      if (file.id === this.open?.fileId) continue
      if ((this.seen.get(file.id) ?? -1) !== (signal.ink[file.id] ?? 0)) this.inkQueue.add(file.id)
    }
    if (signal.files !== this.hubFiles) {
      this.hubFiles = signal.files
      for (const file of this.library.allFiles()) if (namedBytes(file).some((sha) => !this.localBytes.has(sha))) this.bytesQueue.add(file.id)
    }
    this.pump()
  }

  private hubVersion(fileId: string): number {
    return readSignal(this.libraryLink.awareness.getStates() as Map<number, Record<string, unknown>>)?.ink[fileId] ?? 0
  }

  private update(): void {
    const busy = this.inkQueue.size > 0 || this.inkRunning.size > 0 || this.bytesQueue.size > 0 || this.bytesRunning
    const openSynced = this.open ? this.open.link.synced || this.open.link.closed : true
    this.status.set(syncState({ connected: this.libraryLink.connected, synced: this.libraryLink.synced && openSynced, busy }))
  }

  private pump(): void {
    this.update()
    if (!this.libraryLink.synced) return
    while (this.inkRunning.size < INK_ROOMS_AT_ONCE) {
      const fileId = [...this.inkQueue].find((id) => !this.inkRunning.has(id))
      if (fileId === undefined) break
      this.inkQueue.delete(fileId)
      if (fileId === this.open?.fileId || !this.library.file(fileId)) continue
      this.inkRunning.add(fileId)
      void this.syncInk(fileId).finally(() => {
        this.inkRunning.delete(fileId)
        this.pump()
      })
    }
    if (!this.bytesRunning) {
      const fileId = this.bytesQueue.values().next().value
      if (fileId === undefined) return this.update()
      this.bytesQueue.delete(fileId)
      this.bytesRunning = true
      void this.syncBytes(fileId).finally(() => {
        this.bytesRunning = false
        this.pump()
      })
    }
    this.update()
  }

  private async syncInk(fileId: string): Promise<void> {
    const version = this.hubVersion(fileId)
    const store = await openStoredDoc(inkDbName(fileId))
    // WHY after the open: the stored state loads first and is no change.
    store.doc.on("update", () => this.events.inkChanged(fileId))
    const link = new RoomLink(store.doc, `ink-${fileId}`, this.options)
    try {
      if (await link.whenSynced(ROOM_SYNC_TIMEOUT_MS)) this.seen.set(fileId, version)
    } finally {
      await link.destroy()
      await store.close()
    }
  }

  private async syncBytes(fileId: string): Promise<void> {
    const file = this.library.file(fileId)
    if (!file) return
    for (const sha256 of namedBytes(file)) await this.syncOneBytes(fileId, file.name, sha256)
  }

  private async syncOneBytes(fileId: string, name: string, sha256: string): Promise<void> {
    const url = `${this.options.filesBase ?? ""}/files/${sha256}`
    const upload = this.localBytes.has(sha256)
    try {
      if (upload) {
        const head = await fetch(url, { method: "HEAD", cache: "no-store" })
        if (head.ok) return
        if (head.status !== 404) throw new Error(`the hub answered ${head.status}`)
        const bytes = await getPdfBytes(sha256)
        if (!bytes) return void this.localBytes.delete(sha256)
        const put = await fetch(url, { method: "PUT", body: bytes as Uint8Array<ArrayBuffer>, headers: { "content-type": "application/pdf" } })
        if (!put.ok) throw new Error((await put.text()).trim() || `the hub answered ${put.status}`)
      } else {
        const res = await fetch(url, { cache: "no-store" })
        // WHY no message: the device that added the PDF did not upload it
        // yet. The hub tells when it has new bytes.
        if (res.status === 404) return
        if (!res.ok) throw new Error(`the hub answered ${res.status}`)
        const bytes = new Uint8Array(await res.arrayBuffer())
        if ((await sha256Hex(bytes)) !== sha256) throw new Error("the bytes that arrived are damaged")
        if (!this.library.file(fileId)) return
        await putPdfBytes(sha256, bytes)
        this.localBytes.add(sha256)
        this.events.bytesChanged(fileId)
      }
      this.reported.delete(sha256)
    } catch (error) {
      // WHY no message offline: the next sync tries again.
      if (!this.libraryLink.connected || this.reported.has(sha256)) return
      this.reported.add(sha256)
      const what = upload ? "upload" : "download"
      this.events.message(`Could not ${what} "${name}": ${reason(error)}. x-pdf tries again at the next sync.`)
    }
  }

  private scheduleSweep(): void {
    if (this.sweepTimer) return
    this.sweepTimer = setTimeout(() => {
      this.sweepTimer = null
      void this.sweep().catch((error: unknown) => this.events.message(`The cleanup of this device failed: ${reason(error)}`))
    }, 300)
  }

  // Deletes the local ink and bytes that no library entry names.
  private async sweep(): Promise<void> {
    if (!this.libraryLink.synced) return
    const files = this.library.allFiles()
    const ids = new Set(files.map((file) => file.id))
    const named = new Set(files.flatMap(namedBytes))
    for (const sha256 of await listPdfKeys()) {
      if (named.has(sha256) || this.adding.has(sha256)) continue
      await deletePdfBytes(sha256)
      this.localBytes.delete(sha256)
    }
    for (const fileId of await listInkIds()) {
      if (!ids.has(fileId) && fileId !== this.open?.fileId) await deleteInkDoc(fileId)
    }
  }
}
