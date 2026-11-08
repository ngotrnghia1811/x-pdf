import type { PDFDocument, PDFImage, PDFPage } from "@cantoo/pdf-lib"
import type { PageItem } from "../ink/page-items"
import { fullPicture, isPicture } from "../ink/picture-item"
import { num, type PdfMatrix } from "./ink-content"
import { addContent } from "./pdf-content"

// WHY a clip: Export keeps the original image pixels and shares one image per hash.
// The matrix handles PDF crop boxes, UserUnit and the original page rotation.
export async function addPictures(out: PDFDocument, page: PDFPage, items: readonly PageItem[], matrix: PdfMatrix, images: Map<string, PDFImage>, load: (sha: string) => Promise<Uint8Array | null>, missing: () => Error): Promise<void> {
  for (const item of items) {
    if (!isPicture(item)) continue
    let image = images.get(item.sha256)
    if (!image) {
      const bytes = await load(item.sha256)
      if (!bytes) throw missing()
      image = bytes[0] === 0x89 ? await out.embedPng(bytes) : await out.embedJpg(bytes)
      images.set(item.sha256, image)
    }
    const full = fullPicture(item)
    const name = page.node.newXObject("Picture", image.ref).toString()
    addContent(page, [
      `q ${matrix.map(num).join(" ")} cm`,
      `${[item.x, item.y, item.w, item.h].map(num).join(" ")} re W n`,
      `${[full.w, 0, 0, -full.h, full.x, full.y + full.h].map(num).join(" ")} cm`,
      `${name} Do Q`,
    ].join("\n"))
  }
}
