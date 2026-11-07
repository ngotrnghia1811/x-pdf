import { createHash, randomBytes } from "node:crypto"
import { createReadStream, watch, type FSWatcher } from "node:fs"
import { link, lstat, mkdir, readdir, readFile, rename, rm, rmdir, unlink, writeFile } from "node:fs/promises"
import path from "node:path"
import { inkCopyPath, isInkCopyFile } from "../../../editor/src/export/ink-copy-name"
import { applyToManifest, emptyManifest, parseManifest, type DiskResult } from "../../../editor/src/folder/folder-manifest"
import { pathKey } from "../../../editor/src/folder/folder-plan"
import type { ApplyAnswer, DiskDir, DiskFile, DiskOp, DiskScan, FileRecord, FolderManifest, ScanAnswer } from "../../../editor/src/folder/folder-types"
import type { DiskOpWithBytes } from "../../../editor/src/host/host-api"

// The disk side of the folder link (P17). The page plans, this agent scans
// the PDF folder, makes the disk changes and keeps the manifest.
//
// Safety rules (data loss is the worst failure):
// - x-pdf never changes the bytes of a PDF file. A write makes a new file.
//   replaceFile writes the bytes that another Mac took from its own disk.
// - Each change checks the inode first. A file that changed since the scan
//   stays as it is, and the next round plans again.
// - A write goes to a temp file in the same folder, then a link or a rename
//   puts it in place. A cut write leaves only the temp file.
// - A file leaves the folder only into the macOS Trash (shell.trashItem).
// - WHY the manifest changes after the disk change: after a cut, the next
//   round sees the old state, plans the same change again, and it ends well.
// - WHY no mute of the watch events: the planner is safe to run again. The
//   changes of x-pdf itself give a round with no change.

const TEMP_PREFIX = ".x-pdf-"
const TEMP_SUFFIX = ".tmp"
const WATCH_DELAY_MS = 400
const RETRY_MS = 5000

export interface FolderAgentOptions {
  manifestFile: string
  // True for the folder that x-pdf makes when it is not there.
  isDefault(root: string): boolean
  trash(absolutePath: string): Promise<void>
  onChange(): void
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function isTemp(name: string): boolean {
  return name.startsWith(TEMP_PREFIX) && name.endsWith(TEMP_SUFFIX)
}

function code(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException | null)?.code
}

async function hashFile(file: string): Promise<string> {
  const hash = createHash("sha256")
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer)
  return hash.digest("hex")
}

export class FolderAgent {
  private root = ""
  private manifest: FolderManifest | null = null
  private watcher: FSWatcher | null = null
  private watchTimer: ReturnType<typeof setTimeout> | null = null
  private retryTimer: ReturnType<typeof setTimeout> | null = null
  // WHY a cache: a hash of every PDF at each scan is slow. Key: the inode.
  private readonly hashes = new Map<number, { size: number; mtimeMs: number; sha256: string }>()

  constructor(private readonly options: FolderAgentOptions) {}

  get folder(): string {
    return this.root
  }

  async setRoot(root: string): Promise<void> {
    this.root = root
    this.manifest = null
    this.hashes.clear()
    let text: string | null = null
    try {
      text = await readFile(this.options.manifestFile, "utf8")
    } catch {
      text = null
    }
    // WHY: a manifest of another folder counts as none, so the change of the
    // folder path is a first run in the new folder, and nothing goes to Trash.
    this.manifest = parseManifest(text, root)
    this.startWatch()
    this.options.onChange()
  }

  stop(): void {
    this.watcher?.close()
    this.watcher = null
    if (this.watchTimer) clearTimeout(this.watchTimer)
    if (this.retryTimer) clearTimeout(this.retryTimer)
  }

  // ---- Watch ----------------------------------------------------------------

  private startWatch(): void {
    this.stop()
    try {
      this.watcher = watch(this.root, { recursive: true }, () => this.changed())
      this.watcher.on("error", () => this.watchFailed())
    } catch {
      this.watchFailed()
    }
  }

  private changed(): void {
    if (this.watchTimer) clearTimeout(this.watchTimer)
    this.watchTimer = setTimeout(() => {
      this.watchTimer = null
      this.options.onChange()
    }, WATCH_DELAY_MS)
  }

  // WHY a retry and a full scan: the folder can be gone for a time (a drive
  // that is not there), and the watch can miss changes after an error.
  private watchFailed(): void {
    this.watcher?.close()
    this.watcher = null
    if (this.retryTimer) clearTimeout(this.retryTimer)
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null
      this.startWatch()
      this.options.onChange()
    }, RETRY_MS)
  }

  // ---- Paths ----------------------------------------------------------------

  // The absolute path of a path in the folder. Refuses a path that leaves it.
  absolute(relative: string): string {
    const parts = relative === "" ? [] : relative.split("/")
    if (parts.some((part) => part === "" || part === "." || part === "..")) throw new Error(`the path "${relative}" is not valid`)
    return path.join(this.root, ...parts)
  }

  // ---- Scan -----------------------------------------------------------------

  private async rootProblem(): Promise<string | null> {
    const missing = `The PDF folder ${this.root} is missing or cannot be read. x-pdf changes nothing until the folder is back. Pick another folder with Change.`
    try {
      const info = await lstat(this.root)
      if (!info.isDirectory()) return `The PDF folder ${this.root} is not a folder. Pick another folder with Change.`
      await readdir(this.root)
      return null
    } catch (error) {
      if (code(error) === "ENOENT" && this.options.isDefault(this.root)) {
        try {
          await mkdir(this.root, { recursive: true })
          this.startWatch()
          return null
        } catch {
          return missing
        }
      }
      return missing
    }
  }

  async scan(): Promise<ScanAnswer> {
    if (this.root === "") return { ok: false, error: "No PDF folder is set." }
    const problem = await this.rootProblem()
    if (problem) return { ok: false, error: problem }
    const scan: DiskScan = { dirs: [], files: [] }
    try {
      await this.walk("", scan)
    } catch (error) {
      return { ok: false, error: `x-pdf could not read the PDF folder ${this.root}: ${errorText(error)}` }
    }
    return { ok: true, root: this.root, scan, manifest: this.manifest ? structuredClone(this.manifest) : null }
  }

  private async walk(dir: string, scan: DiskScan): Promise<boolean> {
    let other = false
    const entries = await readdir(this.absolute(dir), { withFileTypes: true })
    for (const entry of entries) {
      const name = entry.name.normalize("NFC")
      const relative = dir === "" ? name : `${dir}/${name}`
      if (name.startsWith(".")) {
        // WHY: Finder makes .DS_Store, and a cut write leaves a temp file.
        // Other hidden files belong to the user.
        if (name !== ".DS_Store" && !isTemp(name)) other = true
        continue
      }
      if (entry.isDirectory()) {
        const info = await lstat(this.absolute(relative))
        const record: DiskDir = { path: relative, ino: info.ino, other: false }
        scan.dirs.push(record)
        record.other = await this.walk(relative, scan)
      } else if (entry.isFile() && isInkCopyFile(name)) {
        // WHY: an ink copy is an export that x-pdf wrote. It never comes in as
        // a PDF and the link never moves, renames or trashes it. Its folder
        // counts as a folder with other content, so x-pdf never removes it.
        other = true
      } else if (entry.isFile() && /\.pdf$/i.test(name)) {
        scan.files.push(await this.fileInfo(relative))
      } else {
        // Not a PDF, or a link: x-pdf leaves it alone.
        other = true
      }
    }
    return other
  }

  private async fileInfo(relative: string): Promise<DiskFile> {
    const file = this.absolute(relative)
    const info = await lstat(file)
    const cached = this.hashes.get(info.ino)
    let sha256 = cached && cached.size === info.size && cached.mtimeMs === info.mtimeMs ? cached.sha256 : null
    if (sha256 === null) {
      sha256 = await hashFile(file)
      this.hashes.set(info.ino, { size: info.size, mtimeMs: info.mtimeMs, sha256 })
    }
    return { path: relative, ino: info.ino, size: info.size, mtimeMs: info.mtimeMs, sha256 }
  }

  async readFile(relative: string): Promise<Uint8Array> {
    return new Uint8Array(await readFile(this.absolute(relative)))
  }

  // Writes the ink copy of a PDF next to the original: "Math/Notes.pdf" gives
  // "Math/Notes (ink).pdf" (Q-A 12.5 line 3). Returns the path of the copy.
  // - It replaces an older copy. It never touches the original.
  // - WHY a temp file and a rename: a cut write never leaves a broken copy.
  // - WHY the root when the folder is not there: the write must not make a
  //   folder, because the link would read it as a new group.
  async writeInkCopy(relativePdf: string, bytes: Uint8Array): Promise<string> {
    const wanted = inkCopyPath(relativePdf)
    if (wanted === null) throw new Error(`"${relativePdf}" is not the path of a PDF`)
    if (bytes.length < 5 || Buffer.from(bytes.subarray(0, 5)).toString("latin1") !== "%PDF-") throw new Error("the bytes are not a PDF")
    const problem = this.root === "" ? "No PDF folder is set." : await this.rootProblem()
    if (problem) throw new Error(problem)
    const folder = path.posix.dirname(wanted) === "." ? "" : path.posix.dirname(wanted)
    const copy = folder !== "" && (await this.inoAt(folder)) === null ? path.posix.basename(wanted) : wanted
    const target = this.absolute(copy)
    const temp = path.join(path.dirname(target), `${TEMP_PREFIX}${randomBytes(6).toString("hex")}${TEMP_SUFFIX}`)
    await writeFile(temp, bytes, { flag: "wx" })
    try {
      await rename(temp, target)
    } catch (error) {
      await rm(temp, { force: true })
      throw error
    }
    return copy
  }

  // ---- Changes --------------------------------------------------------------

  async apply(ops: DiskOpWithBytes[]): Promise<ApplyAnswer> {
    const errors: string[] = []
    if (this.root === "" || (await this.rootProblem())) return { errors: ["The PDF folder is not there. x-pdf changed nothing."] }
    this.manifest ??= emptyManifest(this.root)
    for (const op of ops) {
      try {
        const result = await this.applyOne(op)
        if (result) applyToManifest(this.manifest, op as DiskOp, result)
      } catch (error) {
        errors.push(`The PDF folder link could not ${describe(op)}: ${errorText(error)}`)
      }
    }
    await this.saveManifest()
    return { errors }
  }

  private async saveManifest(): Promise<void> {
    if (!this.manifest) return
    await mkdir(path.dirname(this.options.manifestFile), { recursive: true })
    const temp = `${this.options.manifestFile}.tmp`
    await writeFile(temp, JSON.stringify(this.manifest))
    await rename(temp, this.options.manifestFile)
  }

  // True when the place is free. A change of the letter case only (Notes to
  // notes) finds the same inode on the Mac disk, which counts as free.
  private async free(relative: string, sameIno?: number): Promise<boolean> {
    try {
      const info = await lstat(this.absolute(relative))
      return sameIno !== undefined && info.ino === sameIno
    } catch (error) {
      if (code(error) === "ENOENT") return true
      throw error
    }
  }

  private async inoAt(relative: string): Promise<number | null> {
    try {
      return (await lstat(this.absolute(relative))).ino
    } catch (error) {
      if (code(error) === "ENOENT") return null
      throw error
    }
  }

  private async record(relative: string, sha256: string): Promise<FileRecord> {
    const info = await lstat(this.absolute(relative))
    this.hashes.set(info.ino, { size: info.size, mtimeMs: info.mtimeMs, sha256 })
    return { path: relative, ino: info.ino, sha256, size: info.size, mtimeMs: info.mtimeMs }
  }

  private async writeTemp(dir: string, bytes: Uint8Array, sha256: string): Promise<string> {
    const actual = createHash("sha256").update(bytes).digest("hex")
    if (actual !== sha256) throw new Error("the bytes do not match their fingerprint")
    const temp = path.join(this.absolute(dir), `${TEMP_PREFIX}${randomBytes(6).toString("hex")}${TEMP_SUFFIX}`)
    await writeFile(temp, bytes, { flag: "wx" })
    return temp
  }

  // Returns what the change made, or null when it changed nothing (the next
  // round plans again from a new scan).
  private async applyOne(op: DiskOpWithBytes): Promise<DiskResult | null> {
    switch (op.kind) {
      case "mkdir": {
        const parent = path.posix.dirname(op.path) === "." ? "" : path.posix.dirname(op.path)
        if ((await this.inoAt(parent)) === null) return null
        if (!(await this.free(op.path))) return null
        await mkdir(this.absolute(op.path))
        return { ino: (await lstat(this.absolute(op.path))).ino }
      }
      case "moveDir": {
        if ((await this.inoAt(op.from)) !== op.ino || !(await this.free(op.to, op.ino))) return null
        await rename(this.absolute(op.from), this.absolute(op.to))
        return {}
      }
      case "removeDir":
        return this.removeDir(op)
      case "leaveDir":
        return {}
      case "writeFile": {
        if (!op.bytes) return null
        if (!(await this.free(op.path))) return null
        const dir = path.posix.dirname(op.path) === "." ? "" : path.posix.dirname(op.path)
        const temp = await this.writeTemp(dir, op.bytes, op.sha256)
        try {
          // WHY link and not rename: link never replaces a file that came
          // in after the check.
          await link(temp, this.absolute(op.path))
        } catch (error) {
          if (code(error) === "EEXIST") return null
          throw error
        } finally {
          await unlink(temp).catch(() => undefined)
        }
        return { record: await this.record(op.path, op.sha256) }
      }
      case "replaceFile": {
        if (!op.bytes || (await this.inoAt(op.path)) !== op.ino) return null
        if ((await hashFile(this.absolute(op.path))) !== op.oldSha256) return null
        const dir = path.posix.dirname(op.path) === "." ? "" : path.posix.dirname(op.path)
        const temp = await this.writeTemp(dir, op.bytes, op.sha256)
        try {
          await rename(temp, this.absolute(op.path))
        } catch (error) {
          await unlink(temp).catch(() => undefined)
          throw error
        }
        return { record: await this.record(op.path, op.sha256) }
      }
      case "moveFile": {
        if ((await this.inoAt(op.from)) !== op.ino || !(await this.free(op.to, op.ino))) return null
        await rename(this.absolute(op.from), this.absolute(op.to))
        const sha256 = this.manifest?.files[op.entryId]?.sha256 ?? (await hashFile(this.absolute(op.to)))
        return { record: await this.record(op.to, sha256) }
      }
      case "trashFile": {
        if ((await this.inoAt(op.path)) !== op.ino) return null
        await this.options.trash(this.absolute(op.path))
        return {}
      }
      default:
        // The records change only the manifest.
        return {}
    }
  }

  // Removes the folder of a deleted group, but only when it holds nothing
  // of the user. Else the folder stays, as a left folder.
  private async removeDir(op: Extract<DiskOp, { kind: "removeDir" }>): Promise<DiskResult | null> {
    if ((await this.inoAt(op.path)) !== op.ino) return null
    const names = await readdir(this.absolute(op.path))
    if (names.some((name) => name !== ".DS_Store" && !isTemp(name))) {
      if (this.manifest) {
        delete this.manifest.dirs[op.groupId]
        this.manifest.left[pathKey(op.path)] = { path: op.path, ino: op.ino }
      }
      return null
    }
    for (const name of names) await rm(path.join(this.absolute(op.path), name), { force: true })
    await rmdir(this.absolute(op.path))
    return {}
  }
}

function describe(op: DiskOp): string {
  switch (op.kind) {
    case "mkdir":
      return `make the folder "${op.path}"`
    case "moveDir":
      return `move the folder "${op.from}" to "${op.to}"`
    case "removeDir":
      return `remove the empty folder "${op.path}"`
    case "writeFile":
    case "replaceFile":
      return `write "${op.path}"`
    case "moveFile":
      return `move "${op.from}" to "${op.to}"`
    case "trashFile":
      return `move "${op.path}" to the Trash`
    default:
      return "update its records"
  }
}
