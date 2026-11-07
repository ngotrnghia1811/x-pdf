import { cleanImportName } from "../library/library-model"
import { freeName, pdfBaseName } from "../library/names"
import { isInkCopyFile } from "../export/ink-copy-name"
import type { DiskDir, DiskFile, DiskOp, DiskScan, FileRecord, FolderManifest, FolderPlan, LibraryOp, LinkFile, LinkGroup, LinkLibrary } from "./folder-types"

// The plan of the folder link (P17, Q-A 3.2, Q-A 5.3): one function takes the
// library, the manifest and a scan of the disk, and returns the changes for
// one round. The page applies them, scans again and plans again, until a
// round has no change. Pure code.
//
// The rules:
// - Each group is a folder, nested like the groups. Each PDF that is not in
//   Trash is the file "<name>.pdf" in the folder of its group.
// - The manifest holds what the link saw last time. A difference between the
//   manifest and the disk is a change in Finder. A difference between the
//   manifest and the library is a change in x-pdf, on this or another device.
// - WHY the inode first: a rename or a move in Finder keeps the inode, so a
//   move never looks like a delete plus an add. A path match and then a
//   SHA-256 match come next.
// - When both sides moved the same item, the library wins, so that two Macs
//   end at the same place. When both sides changed the bytes, the disk wins,
//   because x-pdf never changes the bytes of a PDF itself.
// - A first run (no manifest, or a manifest of another folder) never moves
//   an entry to the Trash.
// - Each round does one level of work: name clashes first, then folders,
//   then files. WHY: a file can go to its folder only when the folder exists.

// WHY: an app that saves a PDF can still write to it. A new or changed file
// waits until it is this old.
export const SETTLE_MS = 2000

const EMPTY_MANIFEST: FolderManifest = { version: 1, root: "", files: {}, dirs: {}, left: {} }

// The compare key of a path. WHY: the Mac disk sees "Notes" and "notes" as
// the same name, and a name can come in two Unicode forms.
export function pathKey(path: string): string {
  return path.normalize("NFC").toLowerCase()
}

function samePath(a: string, b: string): boolean {
  return a.normalize("NFC") === b.normalize("NFC")
}

export function parentOf(path: string): string {
  const at = path.lastIndexOf("/")
  return at < 0 ? "" : path.slice(0, at)
}

export function baseOf(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1)
}

export function joinPath(dir: string, name: string): string {
  return dir === "" ? name : `${dir}/${name}`
}

function depthOf(path: string): number {
  return path.split("/").length
}

function recordOf(file: DiskFile): FileRecord {
  return { path: file.path, ino: file.ino, sha256: file.sha256, size: file.size, mtimeMs: file.mtimeMs }
}

function sameRecord(a: FileRecord, b: FileRecord): boolean {
  return a.path === b.path && a.ino === b.ino && a.sha256 === b.sha256 && a.size === b.size && a.mtimeMs === b.mtimeMs
}

function byString<T>(get: (item: T) => string): (a: T, b: T) => number {
  return (a, b) => (get(a) < get(b) ? -1 : get(a) > get(b) ? 1 : 0)
}

// ---- Name clashes -------------------------------------------------------

// Two groups in one place, or two PDFs in one group, with the same name (for
// example after an offline merge). The first one keeps the name, the others
// get " 2", " 3" (the rule of unit 1.1). WHY a fixed order (the oldest PDF,
// the smallest group id): two Macs that see the same library pick the same
// names, so the result is stable after the merge.
export function planClashes(library: LinkLibrary): LibraryOp[] {
  const ops: LibraryOp[] = []
  const resolve = <T extends { id: string; name: string }>(items: T[], place: (item: T) => string, order: (a: T, b: T) => number, op: (item: T, name: string) => LibraryOp): void => {
    const places = new Map<string, T[]>()
    for (const item of items) places.set(place(item), [...(places.get(place(item)) ?? []), item])
    for (const [, members] of [...places].sort(byString(([p]) => p))) {
      const taken = new Set(members.map((item) => pathKey(item.name)))
      const byName = new Map<string, T[]>()
      for (const item of members) byName.set(pathKey(item.name), [...(byName.get(pathKey(item.name)) ?? []), item])
      for (const [, same] of [...byName].sort(byString(([n]) => n))) {
        if (same.length < 2) continue
        const [, ...others] = [...same].sort(order)
        for (const item of others) {
          const name = freeName(item.name, (candidate) => taken.has(pathKey(candidate)))
          taken.add(pathKey(name))
          ops.push(op(item, name))
        }
      }
    }
  }
  resolve(
    library.groups,
    (group) => group.parentId ?? "",
    byString((group) => group.id),
    (group, name) => ({ kind: "renameGroup", id: group.id, name }),
  )
  resolve(
    library.files.filter((file) => !file.trashed),
    (file) => file.groupId ?? "",
    (a, b) => a.addedAt - b.addedAt || byString<LinkFile>((file) => file.id)(a, b),
    (file, name) => ({ kind: "renameFile", id: file.id, name }),
  )
  return ops
}

// ---- The plan -----------------------------------------------------------

export function planFolder(library: LinkLibrary, manifestIn: FolderManifest | null, scan: DiskScan, now: number): FolderPlan {
  const clashes = planClashes(library)
  if (clashes.length > 0) return { library: clashes, disk: [], unsettled: false }

  // WHY: a library with no entry and a manifest with entries means that the
  // data of the page is gone (for example a new install). Then nothing goes
  // to the Trash, and the files on the disk come in again.
  const firstRun = manifestIn === null || (library.files.length === 0 && library.groups.length === 0)
  const manifest = firstRun ? EMPTY_MANIFEST : manifestIn
  return new Planner(library, manifest, scan, now, firstRun).plan()
}

// The scan with no ink copy ("name (ink).pdf", Q-A 12.5 line 3).
// WHY: an ink copy is the export of a PDF. It must never come in as a new PDF,
// and the link must never move, rename or trash it. The agent does not report
// it. This is the second guard for a scan from another source. The folder of
// a copy counts as a folder with other content, so x-pdf never removes it.
function withoutInkCopies(scan: DiskScan): DiskScan {
  const copies = new Set(scan.files.filter((file) => isInkCopyFile(baseOf(file.path))))
  if (copies.size === 0) return scan
  const holders = new Set([...copies].map((file) => pathKey(parentOf(file.path))))
  return {
    dirs: scan.dirs.map((dir) => (holders.has(pathKey(dir.path)) ? { ...dir, other: true } : dir)),
    files: scan.files.filter((file) => !copies.has(file)),
  }
}

class Planner {
  private readonly libraryOps: LibraryOp[] = []
  private readonly diskOps: DiskOp[] = []
  // True when a new or changed file waits for SETTLE_MS.
  private unsettled = false

  private readonly groups = new Map<string, LinkGroup>()
  private readonly files = new Map<string, LinkFile>()
  private readonly dirByKey = new Map<string, DiskDir>()
  private readonly fileByKey = new Map<string, DiskFile>()
  // The folder of each group in the manifest, found on the disk.
  private readonly dirOf = new Map<string, DiskDir>()
  private readonly groupOfDir = new Map<DiskDir, string>()
  // The file of each entry in the manifest, found on the disk.
  private readonly fileOf = new Map<string, DiskFile>()
  private readonly entryOfFile = new Map<DiskFile, string>()

  private readonly scan: DiskScan

  constructor(
    private readonly library: LinkLibrary,
    private readonly manifest: FolderManifest,
    scanIn: DiskScan,
    private readonly now: number,
    private readonly firstRun: boolean,
  ) {
    this.scan = withoutInkCopies(scanIn)
    const scan = this.scan
    for (const group of library.groups) this.groups.set(group.id, group)
    for (const file of library.files) this.files.set(file.id, file)
    for (const dir of scan.dirs) this.dirByKey.set(pathKey(dir.path), dir)
    for (const file of scan.files) this.fileByKey.set(pathKey(file.path), file)
    this.matchDirs()
    this.matchFiles()
  }

  plan(): FolderPlan {
    const changed = this.planDirs()
    if (!changed) this.planFiles()
    return { library: this.libraryOps, disk: this.diskOps, unsettled: this.unsettled }
  }

  // ---- Matching ---------------------------------------------------------

  private matchDirs(): void {
    const records = Object.entries(this.manifest.dirs).sort(byString(([id]) => id))
    const byIno = new Map<number, DiskDir>()
    for (const dir of this.scan.dirs) byIno.set(dir.ino, dir)
    const take = (groupId: string, dir: DiskDir | undefined): void => {
      if (!dir || this.groupOfDir.has(dir) || this.dirOf.has(groupId)) return
      this.dirOf.set(groupId, dir)
      this.groupOfDir.set(dir, groupId)
    }
    for (const [groupId, record] of records) take(groupId, byIno.get(record.ino))
    for (const [groupId, record] of records) take(groupId, this.dirByKey.get(pathKey(record.path)))
  }

  private matchFiles(): void {
    const records = Object.entries(this.manifest.files).sort(byString(([id]) => id))
    const byIno = new Map<number, DiskFile>()
    for (const file of this.scan.files) byIno.set(file.ino, file)
    const take = (entryId: string, file: DiskFile | undefined): void => {
      if (!file || this.entryOfFile.has(file) || this.fileOf.has(entryId)) return
      this.fileOf.set(entryId, file)
      this.entryOfFile.set(file, entryId)
    }
    for (const [entryId, record] of records) take(entryId, byIno.get(record.ino))
    for (const [entryId, record] of records) take(entryId, this.fileByKey.get(pathKey(record.path)))
    // WHY the SHA-256 last: a move to another disk and back, or a copy and a
    // delete, makes a new inode. The same bytes still name the same PDF.
    for (const [entryId, record] of records) {
      if (this.fileOf.has(entryId)) continue
      const free = this.scan.files.filter((file) => !this.entryOfFile.has(file) && file.sha256 === record.sha256)
      take(entryId, free.find((file) => pathKey(baseOf(file.path)) === pathKey(baseOf(record.path))) ?? free[0])
    }
  }

  // ---- Helpers ----------------------------------------------------------

  private groupPath(groupId: string): string {
    const names: string[] = []
    let at: string | null = groupId
    while (at !== null && names.length <= this.groups.size) {
      const group = this.groups.get(at)
      if (!group) break
      names.unshift(group.name)
      at = group.parentId
    }
    return names.join("/")
  }

  private groupDepth(groupId: string): number {
    return this.groupPath(groupId).split("/").length
  }

  // The live group of a folder: null for the root, undefined when the folder
  // is not a group yet (new, or the folder of a deleted group).
  private liveGroupOfDir(path: string): string | null | undefined {
    if (path === "") return null
    const dir = this.dirByKey.get(pathKey(path))
    const groupId = dir ? this.groupOfDir.get(dir) : undefined
    return groupId !== undefined && this.groups.has(groupId) ? groupId : undefined
  }

  // The folder of a group when it is in its place: "" for the top level.
  private placedDir(groupId: string | null): string | undefined {
    if (groupId === null) return ""
    const dir = this.dirOf.get(groupId)
    return dir && samePath(dir.path, this.groupPath(groupId)) ? dir.path : undefined
  }

  private filesIn(dirPath: string): DiskFile[] {
    return this.scan.files.filter((file) => samePath(parentOf(file.path), dirPath))
  }

  private dirsIn(dirPath: string): DiskDir[] {
    return this.scan.dirs.filter((dir) => samePath(parentOf(dir.path), dirPath))
  }

  private change(op: LibraryOp | DiskOp, side: "library" | "disk"): true {
    if (side === "library") this.libraryOps.push(op as LibraryOp)
    else this.diskOps.push(op as DiskOp)
    return true
  }

  private record(op: DiskOp): void {
    this.diskOps.push(op)
  }

  // ---- Folders ----------------------------------------------------------

  // Returns true when the round changes a folder or a group.
  private planDirs(): boolean {
    let changed = false
    // Groups with a change or a wait in this round. Their subgroups wait.
    const busy = new Set<string>()
    const ancestorBusy = (group: LinkGroup): boolean => {
      let at = group.parentId
      for (let steps = 0; at !== null && steps <= this.groups.size; steps++) {
        if (busy.has(at)) return true
        at = this.groups.get(at)?.parentId ?? null
      }
      return false
    }
    const groups = [...this.groups.values()].sort((a, b) => this.groupDepth(a.id) - this.groupDepth(b.id) || byString<LinkGroup>((group) => group.id)(a, b))

    for (const group of groups) {
      if (ancestorBusy(group)) {
        busy.add(group.id)
        continue
      }
      const record = this.manifest.dirs[group.id]
      const dir = this.dirOf.get(group.id)
      const wanted = this.groupPath(group.id)
      if (record && dir) {
        const diskMoved = !samePath(dir.path, record.path)
        const libraryMoved = !samePath(wanted, record.path)
        if (samePath(dir.path, wanted)) {
          if (record.path !== dir.path || record.ino !== dir.ino) this.record({ kind: "recordDir", groupId: group.id, record: { path: dir.path, ino: dir.ino } })
          continue
        }
        busy.add(group.id)
        if (diskMoved && !libraryMoved) {
          // A rename or a move in Finder.
          const parentId = this.liveGroupOfDir(parentOf(dir.path))
          if (parentId === undefined) continue
          changed = this.change({ kind: "placeGroup", id: group.id, parentId, name: cleanImportName(baseOf(dir.path)) }, "library")
          continue
        }
        // A rename or a move in x-pdf.
        if (this.placedDir(group.parentId) === undefined) continue
        const target = joinPath(this.placedDir(group.parentId) ?? "", group.name)
        const there = this.dirByKey.get(pathKey(target))
        if ((there && there !== dir) || this.fileByKey.has(pathKey(target))) continue
        changed = this.change({ kind: "moveDir", from: dir.path, to: target, groupId: group.id, ino: dir.ino }, "disk")
        continue
      }
      if (record && !dir) {
        // The folder is gone: deleted in Finder, or moved out of the root.
        busy.add(group.id)
        changed = this.change({ kind: "deleteGroup", id: group.id }, "library")
        continue
      }
      // No record: a new group, or a first run.
      const parentDir = this.placedDir(group.parentId)
      if (parentDir === undefined) {
        busy.add(group.id)
        continue
      }
      const target = joinPath(parentDir, group.name)
      const there = this.dirByKey.get(pathKey(target))
      if (there && !this.groupOfDir.has(there)) {
        this.dirOf.set(group.id, there)
        this.groupOfDir.set(there, group.id)
        this.record({ kind: "recordDir", groupId: group.id, record: { path: there.path, ino: there.ino } })
        continue
      }
      busy.add(group.id)
      if (there || this.fileByKey.has(pathKey(target))) continue
      changed = this.change({ kind: "mkdir", path: target, groupId: group.id }, "disk")
    }

    // Folders of groups that x-pdf deleted, on this or another device.
    for (const groupId of Object.keys(this.manifest.dirs).sort()) {
      if (this.groups.has(groupId)) continue
      const dir = this.dirOf.get(groupId)
      if (!dir) {
        this.record({ kind: "forgetDir", groupId })
        continue
      }
      const files = this.filesIn(dir.path)
      const subdirs = this.dirsIn(dir.path)
      // WHY wait: the PDFs and subgroups of a deleted group move to its
      // parent in the library. Their files and folders move out first.
      const tracked = files.some((file) => this.entryOfFile.has(file)) || subdirs.some((sub) => this.groupOfDir.has(sub))
      if (tracked) continue
      if (files.length > 0 || subdirs.length > 0) {
        // New PDFs or folders from Finder: the folder is a group again.
        const parentId = this.liveGroupOfDir(parentOf(dir.path))
        if (parentId === undefined) continue
        this.record({ kind: "forgetDir", groupId })
        changed = this.change({ kind: "createGroup", path: dir.path, name: cleanImportName(baseOf(dir.path)), parentId, ino: dir.ino }, "library")
        continue
      }
      changed = this.change({ kind: dir.other ? "leaveDir" : "removeDir", path: dir.path, groupId, ino: dir.ino }, "disk")
    }

    // Folders that the link left before.
    for (const [key, record] of Object.entries(this.manifest.left)) {
      if (!this.dirByKey.has(key)) this.record({ kind: "forgetLeft", path: record.path })
    }

    // New folders from Finder: new groups. A parent comes before its child.
    const fresh = this.scan.dirs.filter((dir) => !this.groupOfDir.has(dir)).sort((a, b) => depthOf(a.path) - depthOf(b.path) || byString<DiskDir>((dir) => dir.path)(a, b))
    for (const dir of fresh) {
      const left = this.manifest.left[pathKey(dir.path)]
      if (left) {
        const hasContent = this.filesIn(dir.path).length > 0 || this.dirsIn(dir.path).some((sub) => !this.manifest.left[pathKey(sub.path)])
        if (!hasContent) continue
      }
      const parentId = this.liveGroupOfDir(parentOf(dir.path))
      if (parentId === undefined || (parentId !== null && busy.has(parentId))) continue
      if (left) this.record({ kind: "forgetLeft", path: left.path })
      changed = this.change({ kind: "createGroup", path: dir.path, name: cleanImportName(baseOf(dir.path)), parentId, ino: dir.ino }, "library")
    }
    return changed
  }

  // ---- Files ------------------------------------------------------------

  private planFiles(): void {
    const linked = new Set<DiskFile>()
    const files = [...this.files.values()].sort(byString((file) => file.id))
    for (const file of files) {
      const record = this.manifest.files[file.id]
      const disk = this.fileOf.get(file.id)
      if (file.trashed) {
        if (record && disk) this.change({ kind: "trashFile", path: disk.path, entryId: file.id, ino: disk.ino }, "disk")
        else if (record) this.record({ kind: "forgetFile", entryId: file.id })
        continue
      }
      if (record && !disk) {
        // Deleted in Finder, moved to the macOS Trash, or moved out.
        this.change({ kind: "trashFile", id: file.id }, "library")
        this.record({ kind: "forgetFile", entryId: file.id })
        continue
      }
      // WHY: a file with this name would be read as an ink copy and skipped.
      // The entry gets no new file. A file that it already has stays where it
      // is, and the link never writes over or moves to an ink copy name.
      if (isInkCopyFile(`${file.name}.pdf`)) continue
      const dir = this.placedDir(file.groupId)
      if (dir === undefined) continue
      const wanted = joinPath(dir, `${file.name}.pdf`)
      if (record && disk) this.planKnownFile(file, record, disk, wanted)
      else this.planNewEntry(file, wanted, linked)
    }

    // Entries that left the library (Empty Trash on a device that this Mac
    // did not hear from in time). Their files go to the macOS Trash.
    for (const [entryId] of Object.entries(this.manifest.files).sort(byString(([id]) => id))) {
      if (this.files.has(entryId)) continue
      const disk = this.fileOf.get(entryId)
      if (disk && !this.firstRun) this.change({ kind: "trashFile", path: disk.path, entryId, ino: disk.ino }, "disk")
      else this.record({ kind: "forgetFile", entryId })
    }

    // New PDF files from Finder.
    for (const disk of [...this.scan.files].sort(byString((file) => file.path))) {
      if (this.entryOfFile.has(disk) || linked.has(disk)) continue
      const groupId = this.liveGroupOfDir(parentOf(disk.path))
      if (groupId === undefined) continue
      if (this.now - disk.mtimeMs < SETTLE_MS) {
        this.unsettled = true
        continue
      }
      this.change({ kind: "addFile", path: disk.path, name: cleanImportName(pdfBaseName(baseOf(disk.path))), groupId, disk: recordOf(disk) }, "library")
    }
  }

  private planKnownFile(file: LinkFile, record: FileRecord, disk: DiskFile, wanted: string): void {
    if (disk.sha256 !== record.sha256) {
      // Another app saved the PDF. The entry takes the new bytes and keeps its ink.
      if (this.now - disk.mtimeMs < SETTLE_MS) {
        this.unsettled = true
        return
      }
      this.change({ kind: "replaceBytes", id: file.id, disk: recordOf(disk) }, "library")
      return
    }
    if (file.sha256 !== record.sha256) {
      // The other Mac took new bytes from its disk. This Mac writes them too.
      if (file.hasBytes) this.change({ kind: "replaceFile", path: disk.path, entryId: file.id, sha256: file.sha256, ino: disk.ino, oldSha256: disk.sha256 }, "disk")
      return
    }
    const diskMoved = !samePath(disk.path, record.path)
    const libraryMoved = !samePath(wanted, record.path)
    if (samePath(disk.path, wanted)) {
      const now = recordOf(disk)
      if (!sameRecord(now, record)) this.record({ kind: "recordFile", entryId: file.id, record: now })
      return
    }
    if (diskMoved && !libraryMoved) {
      // A rename or a move in Finder.
      const groupId = this.liveGroupOfDir(parentOf(disk.path))
      if (groupId === undefined) return
      this.change({ kind: "placeFile", id: file.id, groupId, name: cleanImportName(pdfBaseName(baseOf(disk.path))) }, "library")
      return
    }
    // A rename or a move in x-pdf. WHY wait for a busy target: the file there
    // comes in as a new entry, and the clash rule gives it another name.
    const there = this.fileByKey.get(pathKey(wanted))
    if ((there && there !== disk) || this.dirByKey.has(pathKey(wanted))) return
    this.change({ kind: "moveFile", from: disk.path, to: wanted, entryId: file.id, ino: disk.ino }, "disk")
  }

  private planNewEntry(file: LinkFile, wanted: string, linked: Set<DiskFile>): void {
    const there = this.fileByKey.get(pathKey(wanted))
    if (there) {
      // The same name and the same bytes: link them and add nothing. Another
      // file comes in as a new entry and gets another name.
      if (!this.entryOfFile.has(there) && !linked.has(there) && there.sha256 === file.sha256) {
        linked.add(there)
        this.record({ kind: "recordFile", entryId: file.id, record: recordOf(there) })
      }
      return
    }
    if (this.dirByKey.has(pathKey(wanted)) || !file.hasBytes) return
    this.change({ kind: "writeFile", path: wanted, entryId: file.id, sha256: file.sha256 }, "disk")
  }
}

// True when the plan holds a change, not only records.
export function planChanges(plan: FolderPlan): boolean {
  return plan.library.length > 0 || plan.disk.some((op) => !RECORD_KINDS.has(op.kind))
}

const RECORD_KINDS = new Set<DiskOp["kind"]>(["recordFile", "forgetFile", "recordDir", "forgetDir", "forgetLeft"])

