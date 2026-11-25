import * as Y from "yjs"
import type { TagColor } from "../library/tags"
import { openStoredDoc, type StoredDoc } from "../storage/yjs-stores"
import { RoomLink, type LinkOptions } from "../sync/room-link"
import {
  DIAGRAMS_ROOM,
  MAX_PICTURE_BYTES,
  MAX_SCENE_BYTES,
  bytesText,
  newRequestId,
  readEntries,
  readEntry,
  readFolderTags,
  readOutcome,
  requestMap,
  resultMap,
  sha256Of,
  textBytes,
  writeFolderTags,
  type DiagramEntry,
  type SaveRequest,
} from "./diagram-model"
import { DiagramStore } from "./diagram-store"
import { hubGet, hubPut } from "./hub-files"
import { applyOutcome, edit, keepMine, markSent, remoteVersion, save, startDraft, type Draft } from "./save-state"

// The diagrams on this device: the room "diagrams" of the hub, a copy of every
// scene, and the unsaved edit of each diagram (unit 4.8, Q-A 2:1.5).
//
// The flow of a save:
// 1. save() writes the scene and the picture to IndexedDB. The draft is "queued".
// 2. pump() uploads both to the hub file store, then writes the save request
//    into the room. The draft is "sent". With no hub, the draft stays "queued".
// 3. The bridge of the owning Mac saves through OpenChamber and writes the
//    answer into the room. reconcile() applies it to the draft.

export const DIAGRAMS_DB = "x-pdf-diagrams-room"
const RETRY_MS = 5000

export interface DiagramSyncOptions {
  link: LinkOptions
  // The name of this device, for the reason of a version in the history.
  device: string
  now?: () => number
}

// `sha` names the scene that the Save queued, or "" when there was nothing to save.
export type SaveReply = { ok: true; sha: string } | { ok: false; message: string }

export class DiagramSync {
  readonly link: RoomLink
  private readonly listeners = new Set<() => void>()
  private readonly drafts = new Map<string, Draft>()
  private readonly store = new DiagramStore()
  // The SHA-256 of the scenes in IndexedDB.
  private readonly local = new Set<string>()
  private writes: Promise<void> = Promise.resolve()
  private pumping = false
  private fetching = false
  private fetchAgain = false
  private retryTimer: ReturnType<typeof setTimeout> | null = null
  private everSynced = false
  private readonly now: () => number

  private constructor(
    private readonly stored: StoredDoc,
    private readonly options: DiagramSyncOptions,
  ) {
    this.now = options.now ?? (() => Date.now())
    this.link = new RoomLink(stored.doc, DIAGRAMS_ROOM, options.link)
  }

  static async start(options: DiagramSyncOptions): Promise<DiagramSync> {
    const stored = await openStoredDoc(DIAGRAMS_DB)
    const sync = new DiagramSync(stored, options)
    await sync.load()
    stored.doc.on("update", () => sync.changed())
    sync.link.onChange(() => {
      if (sync.link.synced) sync.everSynced = true
      sync.emit()
      sync.kick()
    })
    sync.kick()
    return sync
  }

  get doc(): Y.Doc {
    return this.stored.doc
  }

  // WHY both: a socket can be open while the browser knows the network is off.
  get online(): boolean {
    return navigator.onLine !== false && this.link.synced
  }

  private get base(): string {
    return this.options.link.filesBase ?? ""
  }

  entries(): DiagramEntry[] {
    return readEntries(this.doc)
  }

  entry(key: string): DiagramEntry | null {
    return readEntry(this.doc, key)
  }

  // The color tags of a Mac folder or a project folder (unit 4.13, Q-A 2:16.5 line 1).
  folderTags(id: string): TagColor[] {
    return readFolderTags(this.doc, id)
  }

  setFolderTags(id: string, tags: readonly TagColor[]): void {
    writeFolderTags(this.doc, id, tags)
  }

  // True when the list of diagrams is here: a copy on this device has entries, or the hub
  // answered once. WHY: the Recent list drops a diagram that is gone only then (Q-A 2:8.7 line 1).
  // A start with no copy and no hub must not look like "every diagram is gone".
  get listed(): boolean {
    return this.everSynced || this.entries().length > 0
  }

  draft(key: string): Draft | null {
    return this.drafts.get(key) ?? null
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  reconnectNow(): void {
    this.link.reconnectNow()
    this.kick()
  }

  // True when the scene of the entry is on this device.
  onDevice(entry: DiagramEntry): boolean {
    return entry.sha === "" || this.local.has(entry.sha)
  }

  // The scene text of a version, from this device, else from the hub.
  async sceneText(sha: string): Promise<string | null> {
    if (sha === "") return null
    const have = await this.store.getScene(sha)
    if (have) return bytesText(have)
    if (!this.online) return null
    const bytes = await hubGet(this.base, sha)
    if (!bytes) return null
    await this.store.putScene(sha, bytes)
    this.local.add(sha)
    this.emit()
    return bytesText(bytes)
  }

  // The user changed the scene. `base` is the version that the edit started from.
  async edit(key: string, base: number, scene: string): Promise<void> {
    const old = this.drafts.get(key)
    await this.setDraft(old ? edit(old, scene, this.now()) : startDraft(key, base, scene, this.now()))
  }

  // Waits until every draft change is in IndexedDB.
  flush(): Promise<void> {
    return this.writes
  }

  // The user pressed Save, or left the diagram. `picture` is the PNG of the scene.
  async save(key: string, picture: Uint8Array | null): Promise<SaveReply> {
    const draft = this.drafts.get(key)
    if (!draft) return { ok: true, sha: "" }
    if (draft.stage === "clash") return { ok: false, message: "Choose Keep mine or Load the new version first." }
    const prepared = await this.prepare(draft.scene, picture)
    if (!prepared.ok) return prepared
    this.withdraw(draft)
    await this.setDraft(save(draft, newRequestId(), prepared.sha, prepared.pic, this.now()))
    this.kick()
    return { ok: true, sha: prepared.sha }
  }

  // "Keep mine" of the clash bar: the same scene over the current version.
  async keepMine(key: string, picture: Uint8Array | null): Promise<SaveReply> {
    const draft = this.drafts.get(key)
    if (!draft || draft.stage !== "clash") return { ok: true, sha: "" }
    const prepared = await this.prepare(draft.scene, picture)
    if (!prepared.ok) return prepared
    await this.setDraft(keepMine(draft, newRequestId(), prepared.sha, prepared.pic, this.now()))
    this.kick()
    return { ok: true, sha: prepared.sha }
  }

  // "Load the new version" of the clash bar: the edit goes away.
  async discard(key: string): Promise<void> {
    const draft = this.drafts.get(key)
    if (!draft) return
    this.withdraw(draft)
    await this.dropDraft(key)
  }

  async close(): Promise<void> {
    if (this.retryTimer) clearTimeout(this.retryTimer)
    await this.flush()
    await this.link.destroy()
    await this.stored.close()
  }

  // ---- Inside ------------------------------------------------------------

  private async load(): Promise<void> {
    for (const draft of await this.store.drafts()) this.drafts.set(draft.key, draft)
    for (const sha of await this.store.sceneKeys()) this.local.add(sha)
    // WHY: an edit that waited on this device can meet a version that came meanwhile.
    this.reconcile()
  }

  private async prepare(scene: string, picture: Uint8Array | null): Promise<{ ok: true; sha: string; pic: string } | { ok: false; message: string }> {
    const bytes = textBytes(scene)
    if (bytes.length > MAX_SCENE_BYTES) return { ok: false, message: "This diagram is larger than 8 MB. OpenChamber cannot save it." }
    const sha = await sha256Of(bytes)
    await this.store.putScene(sha, bytes)
    this.local.add(sha)
    let pic = ""
    if (picture && picture.length > 0 && picture.length <= MAX_PICTURE_BYTES) {
      pic = await sha256Of(picture)
      await this.store.putPicture(pic, picture)
    }
    return { ok: true, sha, pic }
  }

  private emit(): void {
    for (const listener of this.listeners) listener()
  }

  private setDraft(draft: Draft): Promise<void> {
    this.drafts.set(draft.key, draft)
    this.emit()
    this.writes = this.writes.then(() => this.store.putDraft(draft)).catch(() => undefined)
    return this.writes
  }

  private dropDraft(key: string): Promise<void> {
    this.drafts.delete(key)
    this.emit()
    this.writes = this.writes.then(() => this.store.deleteDraft(key)).catch(() => undefined)
    return this.writes
  }

  // Takes back the request of a draft, for example when a new Save replaces it.
  // WHY: two open requests with the same base would clash with each other.
  private withdraw(draft: Draft): void {
    if (draft.requestId === "" || (draft.stage !== "queued" && draft.stage !== "sent")) return
    const id = draft.requestId
    this.doc.transact(() => {
      requestMap(this.doc).delete(id)
      resultMap(this.doc).delete(id)
    })
  }

  private changed(): void {
    this.reconcile()
    this.emit()
    this.kick()
  }

  // Applies the answers of the bridge and the new versions to each draft.
  private reconcile(): void {
    for (const draft of [...this.drafts.values()]) {
      let next: Draft | null = draft
      if ((draft.stage === "queued" || draft.stage === "sent") && draft.requestId !== "") {
        const outcome = readOutcome(this.doc, draft.requestId)
        if (outcome) {
          next = applyOutcome(draft, draft.requestId, outcome, this.now())
          if (outcome.state !== "waiting") this.finish(draft)
        }
      }
      if (next) {
        const entry = readEntry(this.doc, next.key)
        if (entry) next = remoteVersion(next, entry.version)
      }
      if (next === draft) continue
      if (next) void this.setDraft(next)
      else void this.dropDraft(draft.key)
    }
  }

  // The request and its answer are done. Delete both so the room stays small.
  private finish(draft: Draft): void {
    const id = draft.requestId
    this.doc.transact(() => {
      requestMap(this.doc).delete(id)
      resultMap(this.doc).delete(id)
    })
    if (draft.pic !== "") void this.store.deletePicture(draft.pic).catch(() => undefined)
  }

  private kick(): void {
    void this.pump()
    void this.fetchScenes()
  }

  private retry(): void {
    if (this.retryTimer) return
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null
      this.kick()
    }, RETRY_MS)
  }

  // Uploads the queued saves and writes their requests into the room.
  private async pump(): Promise<void> {
    if (this.pumping) return
    this.pumping = true
    try {
      for (const draft of [...this.drafts.values()]) {
        if (draft.stage !== "queued") continue
        if (!this.online) return this.retry()
        const entry = readEntry(this.doc, draft.key)
        if (!entry) {
          await this.setDraft({ ...draft, stage: "failed", reason: "This diagram is gone from its Mac.", requestId: "" })
          continue
        }
        try {
          const scene = await this.store.getScene(draft.sha)
          if (!scene) throw new Error("The scene is not on this device.")
          await hubPut(this.base, draft.sha, scene)
          if (draft.pic !== "") {
            const picture = await this.store.getPicture(draft.pic)
            if (picture) await hubPut(this.base, draft.pic, picture)
          }
        } catch {
          return this.retry()
        }
        const now = this.drafts.get(draft.key)
        // WHY: the user saved again while the upload ran. The new request goes next.
        if (!now || now.requestId !== draft.requestId || now.stage !== "queued") {
          this.kickLater()
          continue
        }
        const request: SaveRequest = { id: draft.requestId, key: draft.key, mac: entry.mac, base: draft.base, sha: draft.sha, pic: draft.pic, device: this.options.device, time: this.now(), keep: draft.keep }
        this.doc.transact(() => requestMap(this.doc).set(request.id, request))
        await this.setDraft(markSent(now, request.id))
      }
    } finally {
      this.pumping = false
    }
  }

  private kickLater(): void {
    setTimeout(() => this.kick(), 0)
  }

  // Downloads the scenes that this device lacks, one at a time, then removes
  // the scenes that no diagram names.
  private async fetchScenes(): Promise<void> {
    if (this.fetching) {
      this.fetchAgain = true
      return
    }
    this.fetching = true
    try {
      do {
        this.fetchAgain = false
        if (!this.online) return
        for (const entry of this.entries()) {
          if (entry.sha === "" || this.local.has(entry.sha)) continue
          const bytes = await hubGet(this.base, entry.sha)
          if (!bytes) continue
          await this.store.putScene(entry.sha, bytes)
          this.local.add(entry.sha)
          this.emit()
        }
      } while (this.fetchAgain)
      await this.prune()
    } catch {
      this.retry()
    } finally {
      this.fetching = false
    }
  }

  // WHY only after the room synced once: an empty room that did not load yet
  // must not make this device delete its copies.
  private async prune(): Promise<void> {
    if (!this.everSynced) return
    const keepScenes = new Set<string>()
    const keepPictures = new Set<string>()
    for (const entry of this.entries()) if (entry.sha !== "") keepScenes.add(entry.sha)
    for (const draft of this.drafts.values()) {
      if (draft.sha !== "") keepScenes.add(draft.sha)
      if (draft.pic !== "") keepPictures.add(draft.pic)
    }
    for (const sha of await this.store.sceneKeys()) {
      if (keepScenes.has(sha)) continue
      await this.store.deleteScene(sha)
      this.local.delete(sha)
    }
    for (const sha of await this.store.pictureKeys()) if (!keepPictures.has(sha)) await this.store.deletePicture(sha)
  }
}
