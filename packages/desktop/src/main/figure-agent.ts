import { createHash, randomBytes } from "node:crypto"
import { createReadStream, watch, type FSWatcher } from "node:fs"
import { lstat, open, readdir, readFile, realpath, rename, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import { figureCopyPath, figureSizeProblem, isFigurePng, isSafeFigurePath, pngSize } from "../../../editor/src/figures/figure-path"
import type { FigureFile, FigureScanAnswer, FigureSkip } from "../../../editor/src/figures/figure-types"

// The disk side of the figure folder (unit 4.14). The page plans, this agent
// scans the folder and writes the ink copies.
//
// Safety rules (the user's PNG files are the worst thing to lose):
// - The scan only reads. x-pdf never renames, moves, trashes or changes a
//   PNG of the folder.
// - The only write is "<name> (ink).png". It goes to a hidden temp file in the
//   same folder, then ONE rename puts it in place. A cut write leaves only
//   the temp file, and the old copy stays whole.
// - A link is never followed. A path that leaves the folder is refused.
// - A file that is hidden, not a PNG, or named "(ink).png" is left alone.

const TEMP_PREFIX = ".x-pdf-"
const TEMP_SUFFIX = ".tmp"
const WATCH_DELAY_MS = 400
const RETRY_MS = 5000
const HEADER_BYTES = 24

export interface FigureAgentOptions {
  onChange(): void
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

async function hashFile(file: string): Promise<string> {
  const hash = createHash("sha256")
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer)
  return hash.digest("hex")
}

async function readHead(file: string): Promise<Uint8Array> {
  const handle = await open(file, "r")
  try {
    const head = Buffer.alloc(HEADER_BYTES)
    const { bytesRead } = await handle.read(head, 0, HEADER_BYTES, 0)
    return new Uint8Array(head.subarray(0, bytesRead))
  } finally {
    await handle.close()
  }
}

interface Known {
  size: number
  mtimeMs: number
  sha256: string
  width: number
  height: number
}

export class FigureAgent {
  private root = ""
  private rootName = ""
  private watcher: FSWatcher | null = null
  private watchTimer: ReturnType<typeof setTimeout> | null = null
  private retryTimer: ReturnType<typeof setTimeout> | null = null
  // WHY a cache: a hash of every PNG at each scan is slow. Key: the inode.
  private readonly known = new Map<number, Known>()

  constructor(private readonly options: FigureAgentOptions) {}

  get folder(): string {
    return this.root
  }

  // An empty path turns the folder off: no scan, no watch, no write.
  async setRoot(root: string): Promise<void> {
    this.stop()
    this.root = root
    this.rootName = root === "" ? "" : path.basename(root).normalize("NFC")
    this.known.clear()
    if (root !== "") this.startWatch()
    this.options.onChange()
  }

  stop(): void {
    this.watcher?.close()
    this.watcher = null
    if (this.watchTimer) clearTimeout(this.watchTimer)
    if (this.retryTimer) clearTimeout(this.retryTimer)
    this.watchTimer = null
    this.retryTimer = null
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

  // The absolute path of a figure path. Refuses a path that leaves the folder
  // and a path of another folder name.
  absolute(figurePath: string): string {
    if (this.root === "") throw new Error("No figure folder is set.")
    const parts = figurePath.split("/")
    if (!isSafeFigurePath(figurePath) || parts[0] !== this.rootName) throw new Error(`the path "${figurePath}" is not in the figure folder`)
    return path.join(this.root, ...parts.slice(1))
  }

  // ---- Scan -----------------------------------------------------------------

  async scan(): Promise<FigureScanAnswer> {
    if (this.root === "") return { ok: false, error: "No figure folder is set." }
    const missing = `The figure folder ${this.root} is missing or cannot be read. x-pdf changes nothing until the folder is back.`
    try {
      const info = await lstat(this.root)
      if (!info.isDirectory()) return { ok: false, error: `The figure folder ${this.root} is not a folder.` }
    } catch {
      return { ok: false, error: missing }
    }
    const files: FigureFile[] = []
    const skipped: FigureSkip[] = []
    try {
      await this.walk("", files, skipped)
    } catch (error) {
      return { ok: false, error: `x-pdf could not read the figure folder ${this.root}: ${errorText(error)}` }
    }
    files.sort((a, b) => a.path.localeCompare(b.path))
    return { ok: true, root: this.root, files, skipped }
  }

  private async walk(dir: string, files: FigureFile[], skipped: FigureSkip[]): Promise<void> {
    const entries = await readdir(dir === "" ? this.root : path.join(this.root, ...dir.split("/")), { withFileTypes: true })
    for (const entry of entries) {
      const name = entry.name.normalize("NFC")
      // WHY: hidden files and the temp files of a cut write belong to the Mac.
      if (name.startsWith(".")) continue
      const relative = dir === "" ? name : `${dir}/${name}`
      // WHY isDirectory and isFile: a link answers false to both, so a link
      // never leads out of the folder.
      if (entry.isDirectory()) await this.walk(relative, files, skipped)
      else if (entry.isFile() && isFigurePng(name)) await this.look(relative, files, skipped)
    }
  }

  private async look(relative: string, files: FigureFile[], skipped: FigureSkip[]): Promise<void> {
    const figurePath = `${this.rootName}/${relative}`
    const file = path.join(this.root, ...relative.split("/"))
    try {
      const info = await lstat(file)
      let known = this.known.get(info.ino)
      if (!known || known.size !== info.size || known.mtimeMs !== info.mtimeMs) {
        const size = pngSize(await readHead(file))
        const problem = info.size === 0 ? "is empty" : figureSizeProblem(size)
        if (problem || !size) {
          skipped.push({ path: figurePath, reason: problem ?? "is not a PNG picture" })
          return
        }
        known = { size: info.size, mtimeMs: info.mtimeMs, sha256: await hashFile(file), width: size.width, height: size.height }
        this.known.set(info.ino, known)
      }
      files.push({ path: figurePath, size: known.size, sha256: known.sha256, width: known.width, height: known.height })
    } catch (error) {
      skipped.push({ path: figurePath, reason: `cannot be read: ${errorText(error)}` })
    }
  }

  // The bytes of one figure on the disk.
  async readFile(figurePath: string): Promise<Uint8Array> {
    const file = this.absolute(figurePath)
    if (!isFigurePng(path.basename(file))) throw new Error(`"${figurePath}" is not a figure`)
    if (!(await lstat(file)).isFile()) throw new Error(`"${figurePath}" is not a file`)
    return new Uint8Array(await readFile(file))
  }

  // ---- Write ----------------------------------------------------------------

  // Writes "<name> (ink).png" next to the figure. Returns the path of the
  // copy. It replaces an older copy and never touches the figure.
  // - WHY a PNG check: a bug in the page must not put other bytes in a file
  //   that x-editor shows.
  // - WHY the figure must be there: a figure that left the folder gets no
  //   more copies, and its last copy stays.
  // - WHY the real path check: a folder link inside the figure folder must
  //   not make x-pdf write outside of it.
  async writeCopy(figurePath: string, bytes: Uint8Array): Promise<string> {
    const wanted = figureCopyPath(figurePath)
    if (wanted === null) throw new Error(`"${figurePath}" is not the path of a figure`)
    if (pngSize(bytes.subarray(0, HEADER_BYTES)) === null) throw new Error("the bytes are not a PNG picture")
    const original = this.absolute(figurePath)
    if (!(await lstat(original)).isFile()) throw new Error(`"${figurePath}" is not a file`)
    const target = this.absolute(wanted)
    const folder = await realpath(path.dirname(target))
    const root = await realpath(this.root)
    if (folder !== root && !folder.startsWith(`${root}${path.sep}`)) throw new Error("the folder of the figure is outside the figure folder")
    const temp = path.join(folder, `${TEMP_PREFIX}${randomBytes(6).toString("hex")}${TEMP_SUFFIX}`)
    await writeFile(temp, bytes, { flag: "wx" })
    try {
      await rename(temp, path.join(folder, path.basename(target)))
    } catch (error) {
      await rm(temp, { force: true })
      throw error
    }
    return wanted
  }
}
