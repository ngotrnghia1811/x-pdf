import * as pdfjs from "pdfjs-dist"
import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from "pdfjs-dist"
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url"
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

export interface OpenPdf {
  pageCount: number
  sizes: PageSize[] // page units: pdf.js at scale 1, with the page rotation
  renderPage(index: number, canvas: HTMLCanvasElement, pixelsPerUnit: number): Promise<boolean>
  destroy(): Promise<void>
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
  const running = new Map<number, RenderTask>()

  return {
    pageCount: doc.numPages,
    sizes,
    // Returns false when a newer render of the same page cancelled this one.
    async renderPage(index, canvas, pixelsPerUnit) {
      const page = pages[index]
      if (!page) return false
      running.get(index)?.cancel()
      const viewport = page.getViewport({ scale: pixelsPerUnit })
      const task = page.render({ canvas, viewport, background: "#ffffff" })
      running.set(index, task)
      try {
        await task.promise
        return true
      } catch (error) {
        if ((error as { name?: string }).name === "RenderingCancelledException") return false
        throw error
      } finally {
        if (running.get(index) === task) running.delete(index)
      }
    },
    async destroy() {
      for (const task of running.values()) task.cancel()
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
  try {
    const page = await (await task.promise).getPage(1)
    const base = page.getViewport({ scale: 1 })
    const scale = Math.min(width / base.width, height / base.height) * pixelRatio
    const viewport = page.getViewport({ scale })
    const canvas = document.createElement("canvas")
    canvas.width = Math.max(1, Math.round(viewport.width))
    canvas.height = Math.max(1, Math.round(viewport.height))
    await page.render({ canvas, viewport, background: "#ffffff" }).promise
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.8))
    canvas.width = 0
    canvas.height = 0
    if (!blob) throw new Error("the browser made no picture")
    return blob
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
