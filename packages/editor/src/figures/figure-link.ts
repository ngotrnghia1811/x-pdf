import type { StoredBytes } from "../folder/folder-link"
import type { XPdfHost } from "../host/host-api"
import type { Library } from "../library/library-model"
import { figureId } from "./figure-id"
import { folderName } from "./figure-path"
import { makeFigurePdf } from "./figure-pdf"
import { planFigures, type FigureOp, type PlanEntry } from "./figure-plan"
import type { FigureFile } from "./figure-types"

// The link between the library and the figure folder of a Mac (unit 4.14). The page owns the
// library, so the page plans (figure-plan.ts). The main process of the Mac app scans the disk and
// reads the files. This link never writes a PNG file, and it never changes the disk at all.
//
// - A run is one scan and the changes that follow. WHY one run at a time: two runs at once can plan
//   from the same old scan.
// - Setting empty: the run does nothing, so a Mac with no figure folder never scans (Q-A 2:16.4 line 1).
// - A failed scan (the folder is gone or not readable) changes no entry. WHY: an unplugged disk must
//   not move every figure to the Trash.

const RUN_DELAY_MS = 300

export interface FigureLinkDeps {
  host: XPdfHost
  library: Library
  // True while this Mac has a figure folder.
  enabled(): boolean
  // Keeps the bytes of the one-page PDF on this device and returns its data.
  storeBytes(bytes: Uint8Array): Promise<StoredBytes>
  message(text: string): void
  // Called after a run with the ids of the figures whose copy may need a new write: a new figure, a
  // changed original (Q-A 2:16.3 line 4), and every figure at the first scan of a folder.
  changed?(fileIds: string[]): void
  // Replaceable for tests. The default builds a real PDF.
  makePdf?(png: Uint8Array, file: FigureFile): Promise<Uint8Array>
  now?(): number
}

export interface FigureLinkState {
  // The path of the figure folder, or "" while none is set.
  root: string
  // The reason when the scan failed, else null.
  error: string | null
}

// True when the Mac app can scan and read the figure folder.
export function canLinkFigures(host: XPdfHost | null): host is XPdfHost & Required<Pick<XPdfHost, "scanFigures" | "readFigureFile" | "onFigureChange">> {
  return host !== null && typeof host.scanFigures === "function" && typeof host.readFigureFile === "function" && typeof host.onFigureChange === "function"
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

async function sha256Of(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>)
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("")
}

export class FigureLink {
  private running = false
  private again = false
  private started = false
  // The folder that the last run swept. See `changed`.
  private swept = ""
  private timer: ReturnType<typeof setTimeout> | null = null
  private current: FigureLinkState = { root: "", error: null }
  private readonly listeners = new Set<(state: FigureLinkState) => void>()
  // WHY: a PNG that x-pdf cannot show must not come back in every scan. The key has the SHA-256.
  private readonly refused = new Set<string>()
  private readonly told = new Set<string>()
  private readonly ids = new Map<string, string>()

  constructor(private readonly deps: FigureLinkDeps) {}

  get state(): FigureLinkState {
    return this.current
  }

  onChange(listener: (state: FigureLinkState) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  start(): void {
    this.started = true
    this.deps.host.onFigureChange?.(() => this.request())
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

  private setState(state: FigureLinkState): void {
    if (state.root === this.current.root && state.error === this.current.error) return
    this.current = state
    for (const listener of this.listeners) listener(state)
  }

  private tell(text: string): void {
    if (this.told.has(text)) return
    this.told.add(text)
    this.deps.message(text)
  }

  private async idOf(path: string): Promise<string> {
    let id = this.ids.get(path)
    if (id === undefined) {
      id = await figureId(path)
      this.ids.set(path, id)
    }
    return id
  }

  private entries(): PlanEntry[] {
    const entries: PlanEntry[] = []
    for (const file of this.deps.library.allFiles()) {
      if (file.figure === null) continue
      entries.push({ id: file.id, figure: file.figure, figureSha: file.figureSha, trashed: file.trashedAt !== null, gone: file.figureGone !== null })
    }
    return entries
  }

  // One run. Public for the tests.
  async run(): Promise<void> {
    this.running = true
    try {
      if (!this.deps.enabled() || !this.deps.host.scanFigures) {
        this.swept = ""
        this.setState({ root: "", error: null })
        return
      }
      const scan = await this.deps.host.scanFigures()
      if (!scan.ok) {
        this.setState({ root: this.current.root, error: scan.error })
        return
      }
      this.setState({ root: scan.root, error: null })
      for (const skip of scan.skipped) this.tell(`x-pdf skipped the figure "${skip.path}". The file ${skip.reason}.`)
      const found = await Promise.all(scan.files.map(async (file) => ({ id: await this.idOf(file.path), file })))
      const touched = new Set<string>()
      // WHY the first scan of a folder: a figure whose ink came from another device has no copy on this Mac yet.
      if (this.swept !== scan.root) {
        this.swept = scan.root
        for (const file of this.deps.library.figures()) touched.add(file.id)
      }
      for (const op of planFigures(folderName(scan.root), this.entries(), found)) {
        await this.apply(op)
        if (op.kind === "add" || op.kind === "replace") touched.add(op.id)
      }
      if (touched.size > 0) this.deps.changed?.([...touched])
    } catch (error) {
      this.tell(`The figure folder link stopped: ${errorText(error)}`)
    } finally {
      this.running = false
      if (this.again) {
        this.again = false
        this.request()
      }
    }
  }

  private async apply(op: FigureOp): Promise<void> {
    const library = this.deps.library
    switch (op.kind) {
      case "back":
        library.markFigureGone(op.id, null)
        if (op.restore) library.restoreFile(op.id)
        return
      case "gone":
        library.markFigureGone(op.id, (this.deps.now ?? Date.now)())
        library.trashFile(op.id)
        return
      case "add":
      case "replace": {
        const stored = await this.picture(op.file)
        if (!stored) return
        stored.pdf.finish()
        if (op.kind === "add") library.addFigure({ id: op.id, figure: op.file.path, sha256: stored.pdf.sha256, size: stored.pdf.size, figureSha: op.file.sha256 })
        else library.replaceFigure(op.id, { sha256: stored.pdf.sha256, size: stored.pdf.size, figureSha: op.file.sha256 })
      }
    }
  }

  // Reads the PNG, makes the PDF and keeps it on this device. Null when the file changed since the
  // scan (the next scan sees it again) or when x-pdf cannot show it.
  private async picture(file: FigureFile): Promise<{ pdf: StoredBytes } | null> {
    if (this.refused.has(file.sha256)) return null
    let png: Uint8Array
    try {
      png = await this.deps.host.readFigureFile?.(file.path) ?? new Uint8Array()
    } catch (error) {
      this.tell(`x-pdf could not read the figure "${file.path}": ${errorText(error)}`)
      return null
    }
    if ((await sha256Of(png)) !== file.sha256) return null
    try {
      const make = this.deps.makePdf ?? ((bytes: Uint8Array, figure: FigureFile) => makeFigurePdf(bytes, figure))
      return { pdf: await this.deps.storeBytes(await make(png, file)) }
    } catch (error) {
      this.refused.add(file.sha256)
      this.tell(`x-pdf cannot show the figure "${file.path}": ${errorText(error)}`)
      return null
    }
  }
}
