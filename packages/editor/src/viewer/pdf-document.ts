import * as pdfjs from "pdfjs-dist"
import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from "pdfjs-dist"
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url"
import { testHooks } from "../app/test-hooks"
import { pageString } from "../content-search/text-record"
import type { OutlineItem } from "../pages/outline-map"
import type { Matrix } from "../pages/rotation"
import type { TextItemLite } from "../search/page-text"
import type { PageSize } from "./layout"

// Opens a PDF with pdf.js 6.5.438 and renders its pages.
//
// WHY the worker and the data folders come from this server: the service
// worker keeps them in the app shell, so a PDF opens with no network.

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl

const DATA_FOLDERS = {
  cMapUrl: "/pdfjs/cmaps/",
  cMapPacked: true,
  standardFontDataUrl: "/pdfjs/standard_fonts/",
  wasmUrl: "/pdfjs/wasm/",
  iccUrl: "/pdfjs/iccs/",
  verbosity: pdfjs.VerbosityLevel.ERRORS,
}

// The most outline entries that the Contents tab reads. WHY a limit: a PDF
// can hold tens of thousands of entries, and each one needs a lookup.
const MAX_OUTLINE_ITEMS = 3000

export interface RenderOptions {
  signal?: AbortSignal
  // The turn that the user set, on top of the rotation of the PDF page.
  rotation?: number
  // Renders with the same slot cancel each other. WHY: the view and the
  // pictures of the side panel render the same page at the same time.
  slot?: string
  // Draws an area and not the whole page: the top left corner of the area, in
  // page units of the page as shown. The Screenshot of the lasso uses it.
  origin?: { x: number; y: number }
}

export interface OpenPdf {
  pageCount: number
  sizes: PageSize[] // page units: pdf.js at scale 1, with the page rotation
  // Draws page `index` (from 0). The canvas must have the size of the page as
  // shown, after the turn. Returns false when a newer render cancelled this one.
  renderPage(index: number, canvas: HTMLCanvasElement, pixelsPerUnit: number, options?: RenderOptions): Promise<boolean>
  // The table of contents of the PDF, with PDF page numbers.
  outline(): Promise<OutlineItem[]>
  // The text items of page `index` (from 0), for the search.
  textItems(index: number): Promise<TextItemLite[]>
  // Lets pdf.js drop what it keeps for page `index` (operator list, images).
  // WHY: pdf.js keeps them for every page that it drew. A page that left the
  // view needs them no more, and the iPad mini 5 has 3 GB of memory.
  releasePage(index: number): void
  // The transform of the viewport at scale 1: PDF space to the page as shown.
  viewTransform(index: number, turn: number): Matrix | null
  destroy(): Promise<void>
  // Only a document that repairs itself (resilient-pdf.ts) has this. The
  // listener runs after the worker was replaced. Returns the remover.
  onRestart?(listener: () => void): () => void
}

function viewRotation(page: PDFPageProxy, turn: number): number {
  return (((page.rotate + turn) % 360) + 360) % 360
}

export async function openPdf(bytes: Uint8Array): Promise<OpenPdf> {
  // WHY a copy: pdf.js moves the buffer to its worker, and the caller keeps its bytes.
  const task = pdfjs.getDocument({
    data: bytes.slice(),
    ...DATA_FOLDERS,
  })
  const doc: PDFDocumentProxy = await task.promise
  const pages: PDFPageProxy[] = []
  for (let n = 1; n <= doc.numPages; n++) pages.push(await doc.getPage(n))
  const sizes = pages.map((page) => {
    const viewport = page.getViewport({ scale: 1 })
    return { width: viewport.width, height: viewport.height }
  })
  const running = new Map<string, RenderTask>()

  // The PDF page number of an outline destination, or null.
  async function pageNumberOf(dest: string | unknown[] | null): Promise<number | null> {
    try {
      const target = typeof dest === "string" ? await doc.getDestination(dest) : dest
      const first: unknown = Array.isArray(target) ? target[0] : null
      if (typeof first === "number" && Number.isInteger(first)) return first + 1
      if (typeof first === "object" && first !== null) return (await doc.getPageIndex(first as { num: number; gen: number })) + 1
    } catch {
      // A broken destination gives an entry with no page.
    }
    return null
  }

  return {
    pageCount: doc.numPages,
    sizes,
    async renderPage(index, canvas, pixelsPerUnit, options = {}) {
      const page = pages[index]
      if (!page || options.signal?.aborted) return false
      const fault = testHooks().fault
      if (fault === "hang") return new Promise<boolean>(() => undefined)
      if (fault === "fail") throw new Error("forced render failure (test)")
      const slot = `${options.slot ?? "view"}:${index}`
      running.get(slot)?.cancel()
      const origin = options.origin ?? { x: 0, y: 0 }
      const viewport = page.getViewport({ scale: pixelsPerUnit, rotation: viewRotation(page, options.rotation ?? 0), offsetX: -origin.x * pixelsPerUnit, offsetY: -origin.y * pixelsPerUnit })
      const render = page.render({ canvas, viewport, background: "#ffffff" })
      running.set(slot, render)
      const abort = (): void => render.cancel()
      options.signal?.addEventListener("abort", abort, { once: true })
      try {
        await render.promise
        return true
      } catch (error) {
        if ((error as { name?: string }).name === "RenderingCancelledException") return false
        throw error
      } finally {
        options.signal?.removeEventListener("abort", abort)
        if (running.get(slot) === render) running.delete(slot)
      }
    },
    async outline() {
      const roots = await doc.getOutline()
      if (!roots) return []
      let budget = MAX_OUTLINE_ITEMS
      const walk = async (list: typeof roots): Promise<OutlineItem[]> => {
        const result: OutlineItem[] = []
        for (const node of list) {
          if (budget <= 0) break
          budget -= 1
          result.push({ title: node.title, pageNumber: await pageNumberOf(node.dest), items: await walk(node.items) })
        }
        return result
      }
      return walk(roots)
    },
    releasePage(index) {
      pages[index]?.cleanup()
    },
    async textItems(index) {
      const page = pages[index]
      if (!page) return []
      const content = await page.getTextContent()
      const items: TextItemLite[] = []
      for (const item of content.items) {
        if ("str" in item) items.push({ str: item.str, hasEOL: item.hasEOL, transform: item.transform, width: item.width })
      }
      return items
    },
    viewTransform(index, turn) {
      const page = pages[index]
      if (!page) return null
      return page.getViewport({ scale: 1, rotation: viewRotation(page, turn) }).transform as Matrix
    },
    async destroy() {
      for (const render of running.values()) render.cancel()
      await task.destroy()
    },
  }
}

// A small picture of page 1 for the file list, as a JPEG. It fits in a box
// of `width` x `height` CSS px at the given pixel ratio.
// WHY not openPdf: it loads every page, and a long PDF is slow on the iPad
// mini 5. A picture needs page 1 only.
export async function firstPagePicture(bytes: Uint8Array, width: number, height: number, pixelRatio: number): Promise<Blob> {
  const task = pdfjs.getDocument({
    data: bytes.slice(),
    ...DATA_FOLDERS,
  })
  const canvas = document.createElement("canvas")
  try {
    const page = await (await task.promise).getPage(1)
    const base = page.getViewport({ scale: 1 })
    const scale = Math.min(width / base.width, height / base.height) * pixelRatio
    const viewport = page.getViewport({ scale })
    canvas.width = Math.max(1, Math.round(viewport.width))
    canvas.height = Math.max(1, Math.round(viewport.height))
    await page.render({ canvas, viewport, background: "#ffffff" }).promise
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.8))
    if (!blob) throw new Error("the browser made no picture")
    return blob
  } finally {
    canvas.width = 0
    canvas.height = 0
    await task.destroy()
  }
}

// The printed text of each page of a PDF, for the content search of the file list (unit 4.13,
// Q-A 2:18.3 line 3). `bytes` must be a buffer that the caller does not use again.
// WHY not openPdf: it loads every page for a view. This reads the text only. It never renders
// a page and makes no canvas, because the M1 iPad logged a canvas memory over its limit
// before. It frees each page after its read and the document at the end.
// A page that pdf.js cannot read gives an empty text, so one broken page keeps the rest.
// `pause` runs after each few pages, so that the list and the pen stay free.
const PAGES_PER_PAUSE = 3

export async function readPdfText(bytes: Uint8Array, pause?: () => Promise<void>): Promise<string[]> {
  const task = pdfjs.getDocument({ data: bytes, ...DATA_FOLDERS })
  try {
    const doc = await task.promise
    const texts: string[] = []
    for (let n = 1; n <= doc.numPages; n++) {
      try {
        const page = await doc.getPage(n)
        try {
          const content = await page.getTextContent()
          const items: TextItemLite[] = []
          for (const item of content.items) {
            if ("str" in item) items.push({ str: item.str, hasEOL: item.hasEOL, transform: item.transform, width: item.width })
          }
          texts.push(pageString(items))
        } finally {
          page.cleanup()
        }
      } catch {
        texts.push("")
      }
      if (pause && n % PAGES_PER_PAUSE === 0) await pause()
    }
    return texts
  } finally {
    await task.destroy()
  }
}

// The page count of a PDF, to check it before it goes into the library.
export async function countPages(bytes: Uint8Array): Promise<number> {
  const task = pdfjs.getDocument({ data: bytes.slice(), verbosity: pdfjs.VerbosityLevel.ERRORS })
  try {
    const doc = await task.promise
    return doc.numPages
  } finally {
    await task.destroy()
  }
}
