import type { InkDoc } from "../ink/ink-doc"
import { strokeShape } from "../ink/stroke-model"
import { entryShownSize, type PageEntry } from "../pages/page-model"
import { rotationMatrix } from "../pages/rotation"
import type { MarkRect } from "../search/mark-rects"
import { paintStrokes } from "./ink-paint"
import type { PdfPool } from "./pdf-pool"
import { canvasPixels, renderPageEntry } from "./render-page"

// One page of the PDF view: its box, the page canvas, the ink canvas, the
// search marks and the note "Downloading".
//
// WHY two canvases: the saved ink of a page is drawn again only when it
// changes, and the page is drawn again only when the scale changes.
//
// A page far from the view gets canvases of size 0, which frees memory.

export type SurfaceResult = "done" | "stale" | "missing"

export class PageSurface {
  readonly el: HTMLElement
  entry: PageEntry
  private pdfCanvas: HTMLCanvasElement
  private readonly inkCanvas: HTMLCanvasElement
  private readonly marks: HTMLElement
  private readonly note: HTMLElement
  // The canvas pixels for each page unit now. 0 when the canvases are free.
  pixelsPerUnit = 0
  // The bytes of the PDF of this page are not on this device yet.
  waiting = false
  private token = 0
  private hidden: ReadonlySet<string> | null = null
  private readonly array
  private readonly observer: () => void

  constructor(
    entry: PageEntry,
    private readonly ink: InkDoc,
    onInk: (surface: PageSurface) => void,
  ) {
    this.entry = entry
    this.el = document.createElement("div")
    this.el.className = "page"
    this.pdfCanvas = document.createElement("canvas")
    this.pdfCanvas.className = "page-pdf"
    this.inkCanvas = document.createElement("canvas")
    this.inkCanvas.className = "page-ink"
    this.marks = document.createElement("div")
    this.marks.className = "page-marks"
    this.note = document.createElement("div")
    this.note.className = "page-note"
    this.note.textContent = "Downloading"
    this.note.hidden = true
    this.el.append(this.pdfCanvas, this.inkCanvas, this.marks, this.note)
    this.array = ink.page(entry.inkKey)
    this.observer = () => {
      this.updateData()
      this.paintInk()
      onInk(this)
    }
    this.array.observe(this.observer)
    this.updateData()
  }

  destroy(): void {
    this.array.unobserve(this.observer)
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
    this.el.dataset["strokes"] = String(strokes.length)
    // WHY: the browser checks read which strokes are clean shapes.
    this.el.dataset["shapes"] = strokes.flatMap((stroke) => strokeShape(stroke) ?? []).join(",")
    this.el.dataset["bookmarked"] = String(this.entry.bookmarked)
  }

  // ---- Canvases -------------------------------------------------------------

  free(): void {
    this.token += 1
    this.waiting = false
    this.note.hidden = true
    delete this.el.dataset["missing"]
    if (this.pixelsPerUnit === 0 && this.pdfCanvas.width === 0) return
    this.pixelsPerUnit = 0
    for (const canvas of [this.pdfCanvas, this.inkCanvas]) {
      canvas.width = 0
      canvas.height = 0
    }
    delete this.el.dataset["rendered"]
  }

  // The bytes may be here now: try again at the next update.
  retryMissing(): void {
    if (!this.waiting) return
    this.waiting = false
    delete this.el.dataset["missing"]
  }

  // WHY a new canvas: a render into the shown canvas makes it blank until
  // pdf.js ends. The old canvas stays until the new one is ready.
  async render(pool: PdfPool, pixelsPerUnit: number): Promise<SurfaceResult> {
    const token = ++this.token
    const entry = this.entry
    const canvas = document.createElement("canvas")
    canvas.className = "page-pdf"
    const size = canvasPixels(entry, pixelsPerUnit)
    canvas.width = size.width
    canvas.height = size.height
    const result = await renderPageEntry(pool, entry, canvas, pixelsPerUnit, "view")
    if (result === "cancelled" || token !== this.token) {
      canvas.width = 0
      canvas.height = 0
      return "stale"
    }
    if (result === "missing") {
      canvas.width = 0
      canvas.height = 0
      this.waiting = true
      this.note.hidden = false
      this.el.dataset["missing"] = "1"
      return "missing"
    }
    this.note.hidden = true
    delete this.el.dataset["missing"]
    const old = this.pdfCanvas
    this.el.replaceChild(canvas, old)
    old.width = 0
    old.height = 0
    this.pdfCanvas = canvas
    this.pixelsPerUnit = pixelsPerUnit
    this.inkCanvas.width = canvas.width
    this.inkCanvas.height = canvas.height
    this.paintInk()
    this.el.dataset["rendered"] = "1"
    return "done"
  }

  // WHY: the lasso draws the strokes that it drags on the live canvas. The
  // page canvas must not show them at the old place meanwhile. Pass null to
  // show all strokes again.
  setHidden(ids: ReadonlySet<string> | null): void {
    this.hidden = ids
    this.paintInk()
  }

  paintInk(): void {
    if (this.pixelsPerUnit === 0) return
    const entry = this.entry
    const matrix = rotationMatrix(entry.rotation, { width: entry.width, height: entry.height })
    const hidden = this.hidden
    const strokes = this.ink.strokes(entry.inkKey)
    paintStrokes(this.inkCanvas, hidden ? strokes.filter((stroke) => !hidden.has(stroke.id)) : strokes, this.pixelsPerUnit, matrix)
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
