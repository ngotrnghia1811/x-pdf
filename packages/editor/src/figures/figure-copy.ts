import type { PageInk } from "../ink/page-items"
import { isPicture, type PictureItem } from "../ink/picture-item"
import { paintOnPage } from "../viewer/ink-paint"
import { pngSize, type PngSize } from "./figure-path"

// The "<name> (ink).png" copy of a figure (unit 4.14): the original picture with the ink drawn in.
// WHY a new renderer and not renderPagePicture: the base is the PNG, not a PDF page. The page of a
// figure has the pixel size of the PNG, so one page unit is one pixel and nothing scales (Q-A 2:16.3).

export class FigureCopyError extends Error {}

// What the renderer needs from the picture cache of the page.
export interface FigurePictures {
  draw(ctx: CanvasRenderingContext2D, item: PictureItem): Promise<void>
}

// True when the page holds no stroke and no item. WHY: an erased figure writes the plain picture.
export function isEmptyInk(content: PageInk): boolean {
  return content.strokes.length === 0 && content.items.length === 0
}

// The pixel size of the PNG bytes, or an error with a plain sentence.
export function figureCopySize(png: Uint8Array): PngSize {
  const size = pngSize(png.subarray(0, 24))
  if (!size) throw new FigureCopyError("The figure file is not a PNG picture.")
  return size
}

// The bytes of the copy. With no ink these are the bytes of the original, so the pixels are the same
// (Q-A 2:16.3 line 3). With ink the canvas has the size of the original.
export async function renderFigureCopy(png: Uint8Array, content: PageInk, pictures: FigurePictures): Promise<Uint8Array> {
  const size = figureCopySize(png)
  if (isEmptyInk(content)) return png
  const canvas = document.createElement("canvas")
  // WHY try/finally: Safari counts the memory of every canvas until it is released.
  try {
    canvas.width = size.width
    canvas.height = size.height
    const ctx = canvas.getContext("2d")
    if (!ctx) throw new FigureCopyError("The browser gave no canvas for the figure.")
    const base = await createImageBitmap(new Blob([png as Uint8Array<ArrayBuffer>], { type: "image/png" }))
    try {
      ctx.drawImage(base, 0, 0)
    } finally {
      base.close()
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    for (const item of content.items) if (isPicture(item)) await pictures.draw(ctx, item)
    paintOnPage(canvas, content, 1)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"))
    if (!blob) throw new FigureCopyError("The browser could not make a PNG picture.")
    return new Uint8Array(await blob.arrayBuffer())
  } finally {
    canvas.width = 0
    canvas.height = 0
  }
}
