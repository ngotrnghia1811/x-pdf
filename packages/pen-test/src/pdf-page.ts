import * as pdfjs from "pdfjs-dist"
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url"

// Shows page 1 of a PDF with pdf.js. The page loads this module with a
// dynamic import(). WHY: if an old Safari cannot run pdf.js, the page still
// starts, the stylus test still works, and the log says why the PDF failed.

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl

export interface Sheet {
  aspect: number // page height divided by page width
  render(canvas: HTMLCanvasElement, cssWidth: number, dpr: number): Promise<void>
}

export async function loadSheet(url: string): Promise<Sheet> {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`Could not load ${url}: HTTP ${response.status}`)
  const data = new Uint8Array(await response.arrayBuffer())
  const doc = await pdfjs.getDocument({ data }).promise
  const page = await doc.getPage(1)
  const base = page.getViewport({ scale: 1 })

  // One render at a time on the same canvas: a new render waits for the
  // cancelled one to end.
  let running: { cancel(): void; done: Promise<void> } | null = null

  return {
    aspect: base.height / base.width,
    async render(canvas, cssWidth, dpr) {
      if (running) {
        running.cancel()
        await running.done
      }
      const viewport = page.getViewport({ scale: (cssWidth * dpr) / base.width })
      canvas.width = Math.round(viewport.width)
      canvas.height = Math.round(viewport.height)
      canvas.style.width = `${cssWidth}px`
      canvas.style.height = `${Math.round(cssWidth * (base.height / base.width))}px`
      const task = page.render({ canvas, viewport, background: "#ffffff" })
      const done = task.promise.then(
        () => undefined,
        (error: unknown) => {
          // A cancelled render is normal. Any other error goes up to the caller.
          if ((error as { name?: string }).name !== "RenderingCancelledException") throw error
        },
      )
      running = { cancel: () => task.cancel(), done: done.catch(() => undefined) }
      await done
    },
  }
}
