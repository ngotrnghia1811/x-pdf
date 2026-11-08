import { clientLog } from "../app/client-log-setup"
import type { InkDoc } from "../ink/ink-doc"
import { entryShownSize, type PageEntry } from "../pages/page-model"
import { rotationMatrix } from "../pages/rotation"
import { canvasBudget } from "./canvas-budget"
import { InkLayers } from "./ink-layers"
import type { PdfPool } from "./pdf-pool"
import { canvasPixels, renderPageEntry } from "./render-page"

// The small pictures of the pages in the side panel (Q-A 10.3). Each device
// makes its own. They are not synced and not kept after the page closes.
//
// WHY one at a time: the iPad mini 5 is slow. A set draws the pictures that
// are in view first, one after the other, with a short pause between two.
// A picture that leaves the view gets a canvas of size 0, so a PDF of 240
// pages holds only a few canvases.
// WHY a delay for the ink: a stroke in progress changes the ink many times.
// The picture draws again about 1 s after the last change.

export const THUMB_CSS_WIDTH = 120
let thumbCount = 0
const INK_DELAY_MS = 1000
const PAUSE_MS = 60
const BUDGET_RETRY_MS = 2000

export class Thumb {
  readonly el: HTMLElement
  entry: PageEntry
  private readonly pdfCanvas: HTMLCanvasElement
  private readonly layers = new InkLayers("thumb-hl", "thumb-ink")
  visible = false
  // What the canvases show now. Empty when they are free.
  private shownKey = ""
  private inkDirty = false
  private missing = false
  // The picture was freed because the canvas budget was full. It draws again
  // when it is in view and the budget allows.
  trimmed = false
  // WHY a counter: the canvas budget names the owner of each canvas.
  private readonly owner = `thumb:${++thumbCount}`
  private inkTimer = 0
  private readonly array
  private readonly observer: () => void
  private readonly stopItems: () => void

  constructor(
    entry: PageEntry,
    private readonly ink: InkDoc,
    private readonly wake: () => void,
  ) {
    this.entry = entry
    this.el = document.createElement("div")
    this.el.className = "thumb-frame"
    this.pdfCanvas = document.createElement("canvas")
    this.el.append(this.pdfCanvas, this.layers.pictures, this.layers.highlight, this.layers.pen)
    this.fit()
    this.array = ink.page(entry.inkKey)
    this.observer = () => {
      window.clearTimeout(this.inkTimer)
      this.inkTimer = window.setTimeout(() => {
        this.inkDirty = true
        this.wake()
      }, INK_DELAY_MS)
    }
    this.array.observe(this.observer)
    this.stopItems = ink.items.observe(entry.inkKey, this.observer)
  }

  private fit(): void {
    const size = entryShownSize(this.entry)
    this.el.style.aspectRatio = `${size.width} / ${size.height}`
  }

  private lookKey(): string {
    const e = this.entry
    return JSON.stringify([e.source, e.rotation, e.width, e.height])
  }

  setEntry(entry: PageEntry): void {
    this.entry = entry
    this.fit()
    // A new look (a turn) draws again now. The key check in `needsDraw` sees it.
    this.missing = false
    this.wake()
  }

  needsDraw(): boolean {
    if (!this.visible) return false
    if (this.missing || this.trimmed) return false
    return this.shownKey !== this.lookKey() || this.inkDirty
  }

  retryMissing(): void {
    this.missing = false
    this.inkDirty = true
    this.wake()
  }

  free(): void {
    window.clearTimeout(this.inkTimer)
    this.shownKey = ""
    this.inkDirty = false
    this.pdfCanvas.width = 0
    this.pdfCanvas.height = 0
    this.layers.free()
    canvasBudget.set(this.budgetKey(), 0)
  }

  private budgetKey(): string {
    return this.owner
  }

  // Frees the picture and waits until it is in view with room in the budget.
  trim(): void {
    this.free()
    this.trimmed = true
  }

  destroy(): void {
    this.array.unobserve(this.observer)
    this.stopItems()
    this.free()
  }

  async draw(pool: PdfPool): Promise<void> {
    const entry = this.entry
    const key = this.lookKey()
    // WHY clientWidth: the UI scale changes the picture size on the screen.
    const ppu = (((this.el.clientWidth || THUMB_CSS_WIDTH) * (window.devicePixelRatio || 1)) / entryShownSize(entry).width) || 1
    if (this.shownKey !== key) {
      const scratch = document.createElement("canvas")
      const size = canvasPixels(entry, ppu)
      scratch.width = size.width
      scratch.height = size.height
      const result = await renderPageEntry(pool, entry, scratch, ppu, "thumb")
      if (result === "missing") {
        this.missing = true
        return
      }
      if (result === "cancelled" || this.lookKey() !== key || !this.visible) {
        scratch.width = 0
        return
      }
      this.pdfCanvas.width = scratch.width
      this.pdfCanvas.height = scratch.height
      this.pdfCanvas.getContext("2d")?.drawImage(scratch, 0, 0)
      scratch.width = 0
      this.shownKey = key
    }
    this.inkDirty = false
    const matrix = rotationMatrix(entry.rotation, { width: entry.width, height: entry.height })
    const content = this.ink.content(entry.inkKey)
    this.layers.paint(content, ppu, matrix, this.pdfCanvas.width, this.pdfCanvas.height, true, pool.pictures)
    canvasBudget.set(this.budgetKey(), this.pdfCanvas.width * this.pdfCanvas.height + this.layers.pixels())
  }
}

export class ThumbSet {
  private readonly thumbs = new Set<Thumb>()
  private readonly seen: IntersectionObserver
  private readonly owners = new Map<Element, Thumb>()
  private running = false
  private dead = false

  constructor(
    private readonly pool: PdfPool,
    private readonly ink: InkDoc,
    private readonly root: HTMLElement,
  ) {
    this.seen = new IntersectionObserver(
      (records) => {
        for (const record of records) {
          const thumb = this.owners.get(record.target)
          if (!thumb) continue
          thumb.visible = record.isIntersecting
          if (!record.isIntersecting) thumb.free()
        }
        this.wake()
      },
      { root, rootMargin: "240px 0px" },
    )
  }

  create(entry: PageEntry): Thumb {
    const thumb = new Thumb(entry, this.ink, () => this.wake())
    this.thumbs.add(thumb)
    this.owners.set(thumb.el, thumb)
    this.seen.observe(thumb.el)
    return thumb
  }

  remove(thumb: Thumb): void {
    this.seen.unobserve(thumb.el)
    this.owners.delete(thumb.el)
    this.thumbs.delete(thumb)
    thumb.destroy()
  }

  retryMissing(): void {
    for (const thumb of this.thumbs) thumb.retryMissing()
  }

  destroy(): void {
    this.dead = true
    this.seen.disconnect()
    for (const thumb of this.thumbs) thumb.destroy()
    this.thumbs.clear()
    this.owners.clear()
  }

  private wake(): void {
    if (this.running || this.dead) return
    void this.pump()
  }

  private inRealView(thumb: Thumb): boolean {
    const box = thumb.el.getBoundingClientRect()
    const area = this.root.getBoundingClientRect()
    return box.bottom > area.top && box.top < area.bottom && box.width > 0
  }

  // WHY: the pictures far from the view are the first to go when the canvas
  // budget is full. The pages in the view keep their canvases.
  private trimFar(): void {
    for (const thumb of this.thumbs) if (thumb.visible && !thumb.trimmed && !this.inRealView(thumb)) thumb.trim()
  }

  private untrimNear(): void {
    for (const thumb of this.thumbs) if (thumb.trimmed && this.inRealView(thumb)) thumb.trimmed = false
  }

  private async pump(): Promise<void> {
    this.running = true
    try {
      for (;;) {
        if (this.dead) return
        if (canvasBudget.total() > canvasBudget.limit) {
          this.trimFar()
          // The budget may free up when the pages leave. Look again soon.
          window.setTimeout(() => this.wake(), BUDGET_RETRY_MS)
          return
        }
        this.untrimNear()
        const next = [...this.thumbs].find((thumb) => thumb.needsDraw())
        if (!next) return
        try {
          await next.draw(this.pool)
        } catch (error) {
          // A broken page gives no picture. The page view shows the error.
          clientLog.add("thumb-failed", error instanceof Error ? `${error.name}: ${error.message}` : String(error))
          next.visible = false
        }
        await new Promise<void>((resolve) => window.setTimeout(resolve, PAUSE_MS))
      }
    } finally {
      this.running = false
    }
  }
}
