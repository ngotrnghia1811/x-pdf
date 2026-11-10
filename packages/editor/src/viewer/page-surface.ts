import type { InkDoc } from "../ink/ink-doc"
import { strokeShape } from "../ink/stroke-model"
import { entryShownSize, type PageEntry } from "../pages/page-model"
import { rotationMatrix } from "../pages/rotation"
import type { MarkRect } from "../search/mark-rects"
import { canvasBudget } from "./canvas-budget"
import { InkLayers } from "./ink-layers"
import { onFontReady } from "./note-font"
import type { PdfPool } from "./pdf-pool"
import { canvasPixels, renderPageEntry } from "./render-page"
import { RETRY_NOTE } from "./render-plan"
import type { PictureItem } from "../ink/picture-item"
import type { PictureCache } from "./picture-cache"
import { DetailLayer } from "./detail-layer"
import type { DetailRect } from "./detail-rect"
import type { PageInk } from "../ink/page-items"

// One page of the PDF view: its box, the page canvas, the ink canvas, the
// search marks, the note "Downloading" and the note "Page did not load".
//
// WHY separate canvases: the saved ink of a page is drawn again only when it
// changes, and the page is drawn again only when the scale changes. The
// highlights have their own canvas, which the page multiplies onto the PDF
// (ink-layers.ts).
//
// A page far from the view gets canvases of size 0, which frees memory.

export type SurfaceResult = "done" | "stale" | "missing"

function area(canvas: HTMLCanvasElement): number {
  return canvas.width * canvas.height
}

export class PageSurface {
  readonly el: HTMLElement
  entry: PageEntry
  private pdfCanvas: HTMLCanvasElement
  private readonly layers = new InkLayers("page-hl", "page-ink")
  private readonly marks: HTMLElement
  private readonly note: HTMLElement
  private readonly retry: HTMLButtonElement
  // The canvas pixels for each page unit now. 0 when the canvases are free.
  pixelsPerUnit = 0
  // The bytes of the PDF of this page are not on this device yet.
  waiting = false
  // The render failed or timed out. The note "Page did not load" shows. The
  // column renders the page again after a tap or after a worker restart.
  failed = false
  // The scale of the render that runs now, or 0. WHY: a hung render must not
  // start a new canvas and a new render at each scroll.
  renderingPpu = 0
  private token = 0
  private hidden: ReadonlySet<string> | null = null
  // The text box that the text editor edits. The editor shows its text.
  private editing: string | null = null
  private readonly array
  private readonly observer: () => void
  private readonly stopItems: () => void
  private readonly stopFont: () => void
  private pictures: PictureCache | undefined
  private stopPictures: (() => void) | undefined
  private picturePreview: PictureItem[] = []
  readonly detail: DetailLayer
  private pool: PdfPool | undefined

  constructor(
    entry: PageEntry,
    private readonly ink: InkDoc,
    onInk: (surface: PageSurface) => void,
    onRetry: (surface: PageSurface) => void,
  ) {
    this.entry = entry
    this.el = document.createElement("div")
    this.el.className = "page"
    this.detail = new DetailLayer(this.el, `detail:${entry.id}`)
    this.pdfCanvas = document.createElement("canvas")
    this.pdfCanvas.className = "page-pdf"
    this.marks = document.createElement("div")
    this.marks.className = "page-marks"
    this.note = document.createElement("div")
    this.note.className = "page-note"
    this.note.textContent = "Downloading"
    this.note.hidden = true
    // WHY data-no-draw: a tap on the button must not start a stroke
    // (view-input.ts). WHY pointerup: iOS sends no click after the touchstart
    // that the view stops.
    this.retry = document.createElement("button")
    this.retry.type = "button"
    this.retry.className = "page-retry"
    this.retry.dataset["noDraw"] = "1"
    this.retry.textContent = RETRY_NOTE
    this.retry.hidden = true
    this.retry.addEventListener("pointerup", (event) => {
      event.preventDefault()
      onRetry(this)
    })
    this.retry.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") onRetry(this)
    })
    this.el.append(this.pdfCanvas, this.layers.pictures, this.layers.highlight, this.layers.pen, this.marks, this.note, this.retry)
    this.array = ink.page(entry.inkKey)
    this.observer = () => {
      this.updateData()
      this.paintInk()
      onInk(this)
    }
    this.array.observe(this.observer)
    // The text boxes, the text highlights and the comments (unit 3.1).
    this.stopItems = ink.items.observe(entry.inkKey, this.observer)
    // WHY: a canvas draws a text box only when the font is loaded.
    this.stopFont = onFontReady(() => this.paintInk())
    this.updateData()
  }

  destroy(): void {
    this.array.unobserve(this.observer)
    this.stopItems()
    this.stopFont()
    this.stopPictures?.()
    this.free()
  }

  // Takes a new entry. Returns true when the picture must change.
  setEntry(entry: PageEntry): boolean {
    const old = this.entry
    this.entry = entry
    this.updateData()
    const sameLook = old.rotation === entry.rotation && old.width === entry.width && old.height === entry.height && JSON.stringify(old.source) === JSON.stringify(entry.source)
    if (sameLook) return false
    this.free()
    return true
  }

  private updateData(): void {
    this.el.dataset["pageId"] = this.entry.id
    this.el.dataset["kind"] = this.entry.source.kind === "template" ? this.entry.source.template : this.entry.source.kind
    this.el.dataset["rotation"] = String(this.entry.rotation)
    const strokes = this.ink.strokes(this.entry.inkKey)
    const items = this.ink.items.list(this.entry.inkKey)
    this.el.dataset["strokes"] = String(strokes.length)
    // WHY: the browser checks read the count and the kinds of the items.
    this.el.dataset["items"] = items.map((item) => item.kind).join(",")
    // WHY: the browser checks read which strokes are clean shapes.
    this.el.dataset["shapes"] = strokes.flatMap((stroke) => strokeShape(stroke) ?? []).join(",")
    this.el.dataset["bookmarked"] = String(this.entry.bookmarked)
  }

  // ---- Canvases -------------------------------------------------------------

  private budgetKey(): string {
    return `page:${this.entry.id}`
  }

  // The pixels that this page keeps now, for the canvas budget.
  private countPixels(): void {
    canvasBudget.set(this.budgetKey(), area(this.pdfCanvas) + this.layers.pixels())
  }

  // Frees the canvases. Returns true when the page had a picture.
  free(): boolean {
    this.detail.free()
    this.token += 1
    this.waiting = false
    this.renderingPpu = 0
    this.note.hidden = true
    this.retry.hidden = true
    this.failed = false
    delete this.el.dataset["missing"]
    delete this.el.dataset["failed"]
    canvasBudget.set(`${this.budgetKey()}:new`, 0)
    if (this.pixelsPerUnit === 0 && this.pdfCanvas.width === 0) return false
    this.pixelsPerUnit = 0
    this.pdfCanvas.width = 0
    this.pdfCanvas.height = 0
    this.layers.free()
    canvasBudget.set(this.budgetKey(), 0)
    delete this.el.dataset["rendered"]
    return true
  }

  // The bytes may be here now: try again at the next update.
  retryMissing(): void {
    if (!this.waiting) return
    this.waiting = false
    delete this.el.dataset["missing"]
  }

  // The render failed. The page shows the note and waits for a tap, or for a
  // worker restart. The old canvas, if any, stays.
  fail(): void {
    this.failed = true
    this.retry.hidden = false
    this.el.dataset["failed"] = "1"
  }

  clearFailure(): void {
    this.failed = false
    this.retry.hidden = true
    delete this.el.dataset["failed"]
  }

  // Tells whether iOS dropped the pixels of the page canvas. The canvas has a
  // white background, so every pixel has an alpha of 255. A pixel with alpha 0
  // means that the pixels are gone. WHY the middle: it costs one pixel read.
  pixelsLost(): boolean {
    if (this.pixelsPerUnit === 0 || this.pdfCanvas.width === 0) return false
    try {
      const ctx = this.pdfCanvas.getContext("2d")
      if (!ctx) return true
      const data = ctx.getImageData(this.pdfCanvas.width >> 1, this.pdfCanvas.height >> 1, 1, 1).data
      return data[3] === 0
    } catch {
      return false
    }
  }

  // Marks the page as not drawn, so the next update renders it again. The old
  // canvas stays until the new one is ready.
  forgetRender(): void {
    this.pixelsPerUnit = 0
    delete this.el.dataset["rendered"]
  }

  // WHY a new canvas: a render into the shown canvas makes it blank until
  // pdf.js ends. The old canvas stays until the new one is ready.
  async render(pool: PdfPool, pixelsPerUnit: number): Promise<SurfaceResult> {
    this.pool = pool
    if (!this.pictures) {
      this.pictures = pool.pictures
      this.stopPictures = pool.pictures.onChange(() => this.paintInk())
    }
    const token = ++this.token
    const entry = this.entry
    const canvas = document.createElement("canvas")
    canvas.className = "page-pdf"
    const size = canvasPixels(entry, pixelsPerUnit)
    canvas.width = size.width
    canvas.height = size.height
    const newKey = `${this.budgetKey()}:new`
    canvasBudget.set(newKey, area(canvas))
    this.renderingPpu = pixelsPerUnit
    let kept = false
    try {
      const result = await renderPageEntry(pool, entry, canvas, pixelsPerUnit, "view")
      if (result === "cancelled" || token !== this.token) return "stale"
      if (result === "missing") {
        this.waiting = true
        this.note.hidden = false
        this.el.dataset["missing"] = "1"
        return "missing"
      }
      this.note.hidden = true
      this.clearFailure()
      delete this.el.dataset["missing"]
      const old = this.pdfCanvas
      this.el.replaceChild(canvas, old)
      old.width = 0
      old.height = 0
      this.pdfCanvas = canvas
      kept = true
      this.pixelsPerUnit = pixelsPerUnit
      this.paintInk()
      this.el.dataset["rendered"] = "1"
      return "done"
    } finally {
      // WHY: a canvas that nobody uses must not keep its memory. This also
      // holds when pdf.js throws.
      if (!kept) {
        canvas.width = 0
        canvas.height = 0
      }
      if (token === this.token) this.renderingPpu = 0
      canvasBudget.set(newKey, 0)
      this.countPixels()
    }
  }

  // WHY: the lasso draws the strokes and items that it drags on the live
  // canvas, and the text editor shows the text that it edits. The page canvas
  // must not show them at the old place meanwhile. Pass null to show all
  // again.
  setHidden(ids: ReadonlySet<string> | null): void {
    this.hidden = ids
    this.paintInk()
  }

  isHidden(id: string): boolean {
    return this.hidden?.has(id) ?? false
  }

  // The id of the text box in the editor, or null. The page canvas does not
  // draw that box meanwhile.
  setEditing(id: string | null): void {
    this.editing = id
    this.paintInk()
  }

  setPicturePreview(items: PictureItem[]): void {
    this.picturePreview = items
    this.paintInk()
  }

  private content(): PageInk {
    const { strokes, items } = this.ink.content(this.entry.inkKey)
    return { strokes: strokes.filter((stroke) => !this.hidden?.has(stroke.id)), items: [...items.filter((item) => item.id !== this.editing && !this.hidden?.has(item.id)), ...this.picturePreview] }
  }

  renderDetail(pool: PdfPool, rect: DetailRect): Promise<void> {
    this.pool = pool
    return this.detail.render(this.entry, rect, pool, () => this.content())
  }

  paintInk(): void {
    if (this.pool) this.detail.paint(this.entry, this.content(), this.pool)
    if (this.pixelsPerUnit === 0) return
    const entry = this.entry
    const matrix = rotationMatrix(entry.rotation, { width: entry.width, height: entry.height })
    this.layers.paint(this.content(), this.pixelsPerUnit, matrix, this.pdfCanvas.width, this.pdfCanvas.height, false, this.pictures)
    this.countPixels()
  }

  // ---- Search marks -----------------------------------------------------------

  // The boxes are in page units of the page as shown. `current` is the index
  // of the box group of the current match, or -1.
  setMarks(groups: readonly (readonly MarkRect[])[], current: number): void {
    this.marks.replaceChildren()
    if (groups.length === 0) return
    const shown = entryShownSize(this.entry)
    groups.forEach((rects, index) => {
      for (const rect of rects) {
        const mark = document.createElement("div")
        mark.className = index === current ? "mark current" : "mark"
        mark.style.left = `${(rect.x / shown.width) * 100}%`
        mark.style.top = `${(rect.y / shown.height) * 100}%`
        mark.style.width = `${(rect.width / shown.width) * 100}%`
        mark.style.height = `${(rect.height / shown.height) * 100}%`
        this.marks.append(mark)
      }
    })
  }

  hasMarks(): boolean {
    return this.marks.childElementCount > 0
  }
}
