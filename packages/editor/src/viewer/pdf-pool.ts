import type { PageSource } from "../pages/page-model"
import { clientLog } from "../app/client-log-setup"
import { openPdf, type OpenPdf } from "./pdf-document"
import { makeResilientPdf } from "./resilient-pdf"
import { PictureCache } from "./picture-cache"

// The PDFs that the pages of one document use: the own PDF, and the other
// PDFs that joined pages come from.
//
// WHY a pool: a joined page needs the pdf.js document of another PDF. The pool
// opens each one once, and the view, the pictures and the search share it.
// A PDF whose bytes are not on this device yet gives null. The caller shows
// "Downloading" and asks again when the bytes arrive.

export type LoadBytes = (sha256: string) => Promise<Uint8Array | null>

export interface PageInPdf {
  pdf: OpenPdf
  // The page index in that PDF, from 0.
  index: number
}

export class PdfPool {
  readonly pictures: PictureCache
  private readonly open = new Map<string, OpenPdf>()
  private readonly opening = new Map<string, Promise<OpenPdf | null>>()
  private readonly restartListeners = new Set<() => void>()
  private dead = false

  constructor(
    private readonly ownSha256: string,
    own: OpenPdf,
    private readonly load: LoadBytes,
  ) {
    this.pictures = new PictureCache(load)
    this.open.set(ownSha256, own)
    own.onRestart?.(() => this.emitRestart())
  }

  // WHY: a document that repaired itself (resilient-pdf.ts) has a new worker.
  // The views render the pages that failed once more.
  onRestart(listener: () => void): () => void {
    this.restartListeners.add(listener)
    return () => this.restartListeners.delete(listener)
  }

  private emitRestart(): void {
    for (const listener of this.restartListeners) listener()
  }

  // The PDF if it is open now.
  get(sha256: string): OpenPdf | null {
    return this.open.get(sha256) ?? null
  }

  // Opens the PDF when its bytes are on this device. Null when they are not.
  ensure(sha256: string): Promise<OpenPdf | null> {
    const ready = this.open.get(sha256)
    if (ready) return Promise.resolve(ready)
    let pending = this.opening.get(sha256)
    if (!pending) {
      pending = this.openFromBytes(sha256).finally(() => this.opening.delete(sha256))
      this.opening.set(sha256, pending)
    }
    return pending
  }

  private async openFromBytes(sha256: string): Promise<OpenPdf | null> {
    const bytes = await this.load(sha256)
    if (!bytes || this.dead) return null
    const pdf = makeResilientPdf(await openPdf(bytes), {
      reopen: async () => {
        const again = await this.load(sha256)
        if (!again) throw new Error("the PDF file is not on this device")
        return openPdf(again)
      },
      log: (kind, text) => clientLog.add(kind, `joined ${sha256.slice(0, 8)}: ${text}`),
    })
    if (this.dead) {
      void pdf.destroy()
      return null
    }
    pdf.onRestart?.(() => this.emitRestart())
    this.open.set(sha256, pdf)
    return pdf
  }

  private target(source: PageSource): { sha256: string; index: number } | null {
    if (source.kind === "own") return { sha256: this.ownSha256, index: source.n - 1 }
    if (source.kind === "joined") return { sha256: source.sha256, index: source.n - 1 }
    return null
  }

  // The PDF page of a page source if it is open now.
  find(source: PageSource): PageInPdf | null {
    const target = this.target(source)
    const pdf = target ? this.get(target.sha256) : null
    return target && pdf && target.index >= 0 && target.index < pdf.pageCount ? { pdf, index: target.index } : null
  }

  // The same, and it opens the PDF when needed. Null when its bytes are missing.
  async findOrOpen(source: PageSource): Promise<PageInPdf | null> {
    const target = this.target(source)
    if (!target) return null
    const pdf = await this.ensure(target.sha256)
    return pdf && target.index >= 0 && target.index < pdf.pageCount ? { pdf, index: target.index } : null
  }

  // WHY the own PDF stays open: main.ts closes it with the view.
  destroy(): void {
    this.dead = true
    this.pictures.destroy()
    for (const [sha256, pdf] of this.open) if (sha256 !== this.ownSha256) void pdf.destroy()
    this.open.clear()
  }
}
