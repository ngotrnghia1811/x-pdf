import type { PictureArea } from "../export/picture-area"
import type { StrokeItem } from "../ink/stroke-model"
import type { PageEntry } from "../pages/page-model"
import { rotationMatrix, type Matrix } from "../pages/rotation"
import { paintStrokes } from "./ink-paint"
import type { PdfPool } from "./pdf-pool"
import { renderPageEntry } from "./render-page"

// The PNG picture of an area of a page: the PDF page (or the lines of an
// added page) and the ink, as the screen shows them.
//
// WHY a new render: the canvas of the screen can be at a low zoom. pdf.js
// draws the area again at the size of the picture, so the text stays sharp.

export class PictureError extends Error {}

export async function renderPagePicture(pool: PdfPool, entry: PageEntry, strokes: StrokeItem[], area: PictureArea): Promise<Blob> {
  const canvas = document.createElement("canvas")
  const ink = document.createElement("canvas")
  // WHY try/finally: Safari counts the memory of every canvas until it is
  // released. A failed picture must not keep two big canvases.
  try {
    canvas.width = area.pixelWidth
    canvas.height = area.pixelHeight
    const result = await renderPageEntry(pool, entry, canvas, area.pixelsPerUnit, "picture", area.origin)
    if (result === "missing") throw new PictureError("The PDF is not on this device yet. Wait for the download, then try again.")
    if (result === "cancelled") throw new PictureError("The picture was cancelled. Try again.")
    const ctx = canvas.getContext("2d")
    if (!ctx) throw new PictureError("The browser gave no canvas for the picture.")
    ink.width = area.pixelWidth
    ink.height = area.pixelHeight
    // The strokes are in the unrotated page. The matrix turns them, then the
    // origin moves the area to the corner of the picture.
    const [a, b, c, d, e, f] = rotationMatrix(entry.rotation, { width: entry.width, height: entry.height })
    const matrix: Matrix = [a, b, c, d, e - area.origin.x, f - area.origin.y]
    paintStrokes(ink, strokes, area.pixelsPerUnit, matrix)
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.drawImage(ink, 0, 0)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"))
    if (!blob) throw new PictureError("The browser could not make a PNG picture.")
    return blob
  } finally {
    ink.width = 0
    ink.height = 0
    canvas.width = 0
    canvas.height = 0
  }
}
