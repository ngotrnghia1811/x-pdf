import { deliverPicture, type PictureDelivery } from "../export/deliver-picture"
import { PICTURE_PAD, pictureArea, pictureFileName } from "../export/picture-area"
import { host } from "../host/host-api"
import type { Box } from "../ink/lasso-transform"
import type { PageInk } from "../ink/page-items"
import type { PageEntry } from "../pages/page-model"
import { renderPagePicture } from "./page-picture"
import type { PdfPool } from "./pdf-pool"

// The Screenshot of the lasso menu: a PNG of the area of the dashed box, then
// the delivery (export/deliver-picture.ts).

export interface ScreenshotInput {
  pool: PdfPool
  entry: PageEntry
  pageNumber: number
  // All the ink of the page, strokes and items. The picture shows it as the
  // screen does.
  content: PageInk
  box: Box
  // True when the box wraps ink. The picture then adds a small margin.
  ink: boolean
  // The name of the PDF.
  name: string
}

// The words for the user after a delivery, or null when the system showed its
// own sheet.
export function screenshotMessage(delivery: PictureDelivery): string | null {
  if (delivery.kind === "copied") return "Picture copied"
  if (delivery.kind === "download") return `Picture saved as "${delivery.fileName}" in your downloads.`
  return null
}

export async function takeScreenshot(input: ScreenshotInput): Promise<string | null> {
  const area = pictureArea(input.box, input.entry, input.ink ? PICTURE_PAD : 0)
  if (!area) throw new Error("The area is outside the page.")
  const picture = renderPagePicture(input.pool, input.entry, input.content, area)
  const delivery = await deliverPicture({ picture, fileName: pictureFileName(input.name, input.pageNumber), host: host() })
  return screenshotMessage(delivery)
}
