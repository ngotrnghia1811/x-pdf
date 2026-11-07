import { NotOnDeviceError } from "./build-pdf"
import { CopyQueue } from "./copy-queue"

// Keep ink copies (Q-A 12.5 line 5): on a Mac, the file "name (ink).pdf" next
// to each PDF that has ink or page changes stays current. The keeper holds the
// rules. The queue (copy-queue.ts) holds the timing. The caller holds the
// work, so a test runs the keeper with fakes.
//
// - It rewrites a copy 5 seconds after the last change, also for a change that
//   came from another device.
// - Turn on: it writes the copies of all PDFs that have changes, once.
// - Turn off: it drops the waiting copies. It never deletes a file.
// - A PDF in the Trash keeps its copy in the folder. The keeper skips it.

export interface KeeperFile {
  id: string
  name: string
  sha256: string
  trashed: boolean
}

export interface KeeperDeps {
  // The switch in Settings, read at each use.
  enabled(): boolean
  file(fileId: string): KeeperFile | null
  files(): KeeperFile[]
  hasBytes(sha256: string): boolean
  // The bytes of the copy, or null when the PDF has no changes.
  build(file: KeeperFile): Promise<Uint8Array | null>
  // The path of the PDF in the PDF folder, or null when the folder link has none.
  pdfPath(fileId: string): string | null
  // Writes the copy next to the PDF and answers its path.
  write(pdfPath: string, bytes: Uint8Array): Promise<string>
  message(text: string): void
  delayMs?: number
}

export class InkCopyKeeper {
  private readonly queue: CopyQueue
  // WHY: one message for each PDF, not one for each change.
  private readonly reported = new Set<string>()

  constructor(private readonly deps: KeeperDeps) {
    this.queue = new CopyQueue((fileId) => this.copy(fileId), deps.delayMs)
  }

  // The ink or the page list of a PDF changed, or its bytes arrived.
  touch(fileId: string): void {
    if (this.deps.enabled()) this.queue.touch(fileId)
  }

  // The user turned the switch on.
  sweep(): void {
    if (!this.deps.enabled()) return
    const ids = this.deps
      .files()
      .filter((file) => !file.trashed && this.deps.hasBytes(file.sha256))
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((file) => file.id)
    this.queue.now(ids)
  }

  // The user turned the switch off.
  clear(): void {
    this.queue.clear()
  }

  stop(): void {
    this.queue.stop()
  }

  get pending(): number {
    return this.queue.pending
  }

  private async copy(fileId: string): Promise<void> {
    if (!this.deps.enabled()) return
    const file = this.deps.file(fileId)
    if (!file || file.trashed || !this.deps.hasBytes(file.sha256)) return
    try {
      const bytes = await this.deps.build(file)
      // WHY check again: the user can turn the switch off during the build.
      if (bytes === null || !this.deps.enabled()) return
      await this.deps.write(this.deps.pdfPath(fileId) ?? `${file.name}.pdf`, bytes)
      this.reported.delete(fileId)
    } catch (error) {
      // WHY silent: the bytes arrive later, and the keeper then runs again.
      if (error instanceof NotOnDeviceError || this.reported.has(fileId)) return
      this.reported.add(fileId)
      const reason = error instanceof Error ? error.message : String(error)
      this.deps.message(`x-pdf could not update the ink copy of "${file.name}": ${reason}`)
    }
  }
}
