import type { DiskOpWithBytes, XPdfHost } from "../host/host-api"
import type { Library } from "../library/library-model"
import { joinPath, planChanges, planFolder, SETTLE_MS } from "./folder-plan"
import type { DiskOp, FileRecord, LibraryOp, LinkLibrary } from "./folder-types"

// The link between the library and the PDF folder of a Mac (P17). The page
// owns the library, so the page plans. The main process of the Mac app scans
// the disk, makes the disk changes and keeps the manifest.
//
// - A run repeats rounds (scan, plan, apply) until a round has no change.
// - WHY one run at a time: two runs at once can plan from the same old scan.
// - WHY a cap on the rounds: a bug must not make an endless loop of writes.
//   The next trigger starts a new run.

const MAX_ROUNDS = 20
const RUN_DELAY_MS = 300

export interface StoredBytes {
  sha256: string
  size: number
  pageCount: number
  // Call right before the entry takes the bytes, with no await between.
  // WHY: until then the local cleanup keeps the bytes (HubSync.beginAdd).
  finish(): void
}

export interface FolderLinkDeps {
  host: XPdfHost
  library: Library
  hasBytes(sha256: string): boolean
  readBytes(sha256: string): Promise<Uint8Array | null>
  // Checks the PDF, keeps its bytes on this device and returns its data.
  storeBytes(bytes: Uint8Array): Promise<StoredBytes>
  message(text: string): void
}

export interface FolderLinkState {
  root: string
  // The reason when the link stopped, else null.
  error: string | null
}

// The library as the planner sees it.
export function librarySnapshot(library: Library, hasBytes: (sha256: string) => boolean): LinkLibrary {
  const groups: LinkLibrary["groups"] = []
  library.groups.forEach((_entry, id) => {
    const group = library.group(id)
    if (group) groups.push({ id, name: group.name, parentId: group.parentId })
  })
  // WHY pdfFiles: a figure has no PDF file in the PDF folder, so the link must not plan one for it.
  const files = library.pdfFiles().map((file) => ({
    id: file.id,
    name: file.name,
    groupId: file.groupId,
    sha256: file.sha256,
    addedAt: file.addedAt,
    trashed: file.trashedAt !== null,
    hasBytes: hasBytes(file.sha256),
  }))
  return { groups, files }
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export class FolderLink {
  private running = false
  private again = false
  private timer: ReturnType<typeof setTimeout> | null = null
  private started = false
  private current: FolderLinkState = { root: "", error: null }
  private readonly listeners = new Set<(state: FolderLinkState) => void>()
  // WHY: a file that is not a valid PDF must not come back in every round.
  private readonly refused = new Set<string>()
  private readonly told = new Set<string>()

  constructor(private readonly deps: FolderLinkDeps) {}

  get state(): FolderLinkState {
    return this.current
  }

  onChange(listener: (state: FolderLinkState) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  start(): void {
    this.started = true
    this.deps.host.onFolderChange(() => this.request())
    this.deps.library.doc.on("update", () => this.request())
    this.request(0)
  }

  // Asks for a run soon. Many requests make one run.
  request(delay = RUN_DELAY_MS): void {
    if (!this.started) return
    if (this.running) {
      this.again = true
      return
    }
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.timer = null
      void this.run()
    }, delay)
  }

  // The path of a PDF or a group in the folder, for Show in Finder.
  pathOfFile(fileId: string): string | null {
    const file = this.deps.library.file(fileId)
    if (!file) return null
    return joinPath(file.groupId === null ? "" : this.deps.library.groupPath(file.groupId), `${file.name}.pdf`)
  }

  pathOfGroup(groupId: string): string {
    return this.deps.library.groupPath(groupId)
  }

  private setState(state: FolderLinkState): void {
    if (state.root === this.current.root && state.error === this.current.error) return
    this.current = state
    for (const listener of this.listeners) listener(state)
  }

  private tell(text: string): void {
    if (this.told.has(text)) return
    this.told.add(text)
    this.deps.message(text)
  }

  // One run: rounds until no change. Public for the tests.
  async run(): Promise<void> {
    this.running = true
    try {
      for (let round = 0; round < MAX_ROUNDS; round++) {
        const scan = await this.deps.host.scanFolder()
        if (!scan.ok) {
          this.setState({ root: this.current.root, error: scan.error })
          return
        }
        this.setState({ root: scan.root, error: null })
        const plan = planFolder(librarySnapshot(this.deps.library, this.deps.hasBytes), scan.manifest, scan.scan, Date.now())
        plan.library = plan.library.filter((op) => !(op.kind === "addFile" || op.kind === "replaceBytes") || !this.refused.has(op.disk.sha256))
        const changes = planChanges(plan)
        if (plan.library.length === 0 && plan.disk.length === 0) {
          if (plan.unsettled) this.request(SETTLE_MS)
          return
        }
        const records = await this.applyLibrary(plan.library)
        const errors = await this.applyDisk([...plan.disk, ...records])
        if (errors.length > 0) {
          for (const error of errors) this.tell(error)
          return
        }
        if (!changes) {
          if (plan.unsettled) this.request(SETTLE_MS)
          return
        }
      }
    } catch (error) {
      this.tell(`The PDF folder link stopped: ${errorText(error)}`)
    } finally {
      this.running = false
      if (this.again) {
        this.again = false
        this.request()
      }
    }
  }

  // Makes the library changes. Returns the manifest records of new entries.
  private async applyLibrary(ops: LibraryOp[]): Promise<DiskOp[]> {
    const library = this.deps.library
    const records: DiskOp[] = []
    for (const op of ops) {
      let result: { ok: boolean; reason?: string } = { ok: true }
      switch (op.kind) {
        case "renameFile":
          result = library.renameFile(op.id, op.name)
          break
        case "placeFile":
          result = library.placeFile(op.id, op.groupId, op.name)
          break
        case "trashFile":
          result = library.trashFile(op.id)
          break
        case "renameGroup":
          result = library.renameGroup(op.id, op.name)
          break
        case "placeGroup":
          result = library.placeGroup(op.id, op.parentId, op.name)
          break
        case "deleteGroup":
          result = library.deleteGroup(op.id)
          break
        case "createGroup": {
          const id = library.importGroup(op.name, op.parentId)
          records.push({ kind: "recordDir", groupId: id, record: { path: op.path, ino: op.ino } })
          break
        }
        case "addFile": {
          const stored = await this.readDiskFile(op.path, op.disk)
          if (!stored) break
          stored.finish()
          const id = library.addFile({ name: op.name, sha256: stored.sha256, size: stored.size, pageCount: stored.pageCount, groupId: op.groupId })
          records.push({ kind: "recordFile", entryId: id, record: op.disk })
          break
        }
        case "replaceBytes": {
          const stored = await this.readDiskFile(op.disk.path, op.disk)
          if (!stored) break
          stored.finish()
          result = library.replaceBytes(op.id, stored)
          if (result.ok) records.push({ kind: "recordFile", entryId: op.id, record: op.disk })
          break
        }
      }
      if (!result.ok) this.tell(`The PDF folder link could not change the library: ${result.reason ?? "unknown reason"}`)
    }
    return records
  }

  // Reads a PDF file of the folder into this device. Null when the file
  // changed since the scan (the next round sees it again) or is not a PDF.
  private async readDiskFile(path: string, disk: FileRecord): Promise<StoredBytes | null> {
    let bytes: Uint8Array
    try {
      bytes = await this.deps.host.readFolderFile(path)
    } catch (error) {
      this.tell(`x-pdf could not read "${path}": ${errorText(error)}`)
      return null
    }
    try {
      const stored = await this.deps.storeBytes(bytes)
      if (stored.sha256 === disk.sha256) return stored
      stored.finish()
      return null
    } catch (error) {
      this.refused.add(disk.sha256)
      this.tell(`"${path}" in the PDF folder is not a PDF that x-pdf can open: ${errorText(error)}`)
      return null
    }
  }

  private async applyDisk(ops: DiskOp[]): Promise<string[]> {
    const withBytes: DiskOpWithBytes[] = []
    for (const op of ops) {
      if (op.kind === "writeFile" || op.kind === "replaceFile") {
        const bytes = await this.deps.readBytes(op.sha256)
        if (!bytes) continue
        withBytes.push({ ...op, bytes })
      } else withBytes.push(op)
    }
    if (withBytes.length === 0) return []
    return (await this.deps.host.applyFolder(withBytes)).errors
  }
}
