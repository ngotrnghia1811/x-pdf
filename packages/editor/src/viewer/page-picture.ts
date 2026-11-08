import type { PictureArea } from "../export/picture-area"
import type { PageInk } from "../ink/page-items"
import type { PageEntry } from "../pages/page-model"
import { rotationMatrix, type Matrix } from "../pages/rotation"
import { paintOnPage } from "./ink-paint"
import type { PdfPool } from "./pdf-pool"
import { renderPageEntry } from "./render-page"
import { isPicture } from "../ink/picture-item"

// The PNG picture of an area of a page: the PDF page (or the lines of an
// added page) and the ink, as the screen shows them.
//
// WHY a new render: the canvas of the screen can be at a low zoom. pdf.js
// draws the area again at the size of the picture, so the text stays sharp.

export class PictureError extends Error {}

export async function renderPagePicture(pool: PdfPool, entry: PageEntry, content: PageInk, area: PictureArea): Promise<Blob> {
  const canvas = document.createElement("canvas")
  // WHY try/finally: Safari counts the memory of every canvas until it is
  // released. A failed picture must not keep a big canvas.
  try {
    canvas.width = area.pixelWidth
    canvas.height = area.pixelHeight
    const result = await renderPageEntry(pool, entry, canvas, area.pixelsPerUnit, "picture", area.origin)
    if (result === "missing") throw new PictureError("The PDF is not on this device yet. Wait for the download, then try again.")
    if (result === "cancelled") throw new PictureError("The picture was cancelled. Try again.")
    const ctx = canvas.getContext("2d")
    if (!ctx) throw new PictureError("The browser gave no canvas for the picture.")
    // The ink is in the unrotated page. The matrix turns them, then the
    // origin moves the area to the corner of the picture.
    const [a, b, c, d, e, f] = rotationMatrix(entry.rotation, { width: entry.width, height: entry.height })
    const matrix: Matrix = [a, b, c, d, e - area.origin.x, f - area.origin.y]
    ctx.setTransform(...matrix.map((n) => n * area.pixelsPerUnit) as Matrix)
    for (const item of content.items) if (isPicture(item)) await pool.pictures.draw(ctx, item)
    paintOnPage(canvas, content, area.pixelsPerUnit, matrix)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"))
    if (!blob) throw new PictureError("The browser could not make a PNG picture.")
    return blob
  } finally {
    canvas.width = 0
    canvas.height = 0
  }
}
