import type { PageInk } from "../ink/page-items"
import { entryShownSize, type PageEntry } from "../pages/page-model"
import { rotationMatrix } from "../pages/rotation"
import { canvasBudget } from "./canvas-budget"
import type { DetailRect } from "./detail-rect"
import { InkLayers } from "./ink-layers"
import type { PdfPool } from "./pdf-pool"
import { renderPageEntry } from "./render-page"

// WHY one owner: the column gives this layer to only its middle visible page.
export class DetailLayer {
  private shown: { el: HTMLElement; pdf: HTMLCanvasElement; ink: InkLayers; rect: DetailRect } | null = null
  private pending: AbortController | null = null
  private pendingCanvas: HTMLCanvasElement | null = null
  private key = ""

  constructor(private readonly parent: HTMLElement, private readonly budgetKey: string) {}

  cancel(): void {
    this.pending?.abort()
    this.pending = null
    if (this.pendingCanvas) this.pendingCanvas.width = this.pendingCanvas.height = 0
    this.pendingCanvas = null
    canvasBudget.set(`${this.budgetKey}:new`, 0)
  }

  free(): void {
    this.cancel()
    this.shown?.el.remove()
    if (this.shown) {
      this.shown.pdf.width = this.shown.pdf.height = 0
      this.shown.ink.free()
    }
    this.shown = null
    this.key = ""
    canvasBudget.set(this.budgetKey, 0)
  }

  paint(entry: PageEntry, content: PageInk, pool: PdfPool): void {
    const shown = this.shown
    if (!shown) return
    const matrix = rotationMatrix(entry.rotation, entry)
    matrix[4] -= shown.rect.x
    matrix[5] -= shown.rect.y
    shown.ink.paint(content, shown.rect.pixelsPerUnit, matrix, shown.pdf.width, shown.pdf.height, false, pool.pictures)
    canvasBudget.set(this.budgetKey, shown.pdf.width * shown.pdf.height + shown.ink.pixels())
  }

  async render(entry: PageEntry, rect: DetailRect, pool: PdfPool, content: () => PageInk): Promise<void> {
    const key = JSON.stringify([entry, rect])
    if (key === this.key || this.pending) return
    this.cancel()
    const controller = new AbortController()
    this.pending = controller
    const pdf = document.createElement("canvas")
    pdf.className = "detail-pdf"
    pdf.width = rect.pixelWidth
    pdf.height = rect.pixelHeight
    this.pendingCanvas = pdf
    canvasBudget.set(`${this.budgetKey}:new`, pdf.width * pdf.height)
    try {
      const result = await renderPageEntry(pool, entry, pdf, rect.pixelsPerUnit, "detail", rect, controller.signal)
      if (controller.signal.aborted || result !== "done") return
      const el = document.createElement("div")
      el.className = "page-detail"
      const shown = entryShownSize(entry)
      el.style.left = `${rect.x / shown.width * 100}%`
      el.style.top = `${rect.y / shown.height * 100}%`
      el.style.width = `${rect.width / shown.width * 100}%`
      el.style.height = `${rect.height / shown.height * 100}%`
      el.dataset["ppu"] = String(rect.pixelsPerUnit)
      const ink = new InkLayers("page-hl", "page-ink")
      el.append(pdf, ink.pictures, ink.highlight, ink.pen)
      this.freeShown()
      this.shown = { el, pdf, ink, rect }
      this.key = key
      this.paint(entry, content(), pool)
      this.parent.insertBefore(el, this.parent.querySelector(".page-marks"))
    } finally {
      if (this.pending === controller) {
        this.pending = null
        this.pendingCanvas = null
        canvasBudget.set(`${this.budgetKey}:new`, 0)
      }
      if (this.shown?.pdf !== pdf) pdf.width = pdf.height = 0
    }
  }

  private freeShown(): void {
    const old = this.shown
    if (!old) return
    old.el.remove()
    old.pdf.width = old.pdf.height = 0
    old.ink.free()
    this.shown = null
  }
}
