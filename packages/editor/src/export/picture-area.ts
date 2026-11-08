import type { Box } from "../ink/lasso-transform"
import { rotatePoint, type Rotation } from "../pages/rotation"

// The area of a Screenshot (the lasso menu). All sizes are in page units of
// the page as shown, after the turn. Pure code.

// 2 pixels for each page unit is 144 dpi, as sharp as a retina screen at 100%.
export const PICTURE_PPU = 2

// The longer side of the picture, in pixels. WHY: Safari limits the area of
// a canvas, and a picture of this size still reads well.
export const PICTURE_MAX_SIDE = 4096

// The margin around the ink, in page units. WHY: the box wraps the points and
// half the width of each stroke, and the edge of the picture must not cut it.
export const PICTURE_PAD = 3

export interface PictureArea {
  // The top left corner of the area.
  origin: { x: number; y: number }
  width: number
  height: number
  pixelsPerUnit: number
  pixelWidth: number
  pixelHeight: number
}

export interface PictureBox {
  // The size of the unrotated page.
  width: number
  height: number
  rotation: Rotation
}

// The area for a box in the unrotated page. Returns null when the box lies
// outside the page. WHY a clip to the page: the picture then holds no blank
// area outside the page.
export function pictureArea(box: Box, page: PictureBox, pad: number): PictureArea | null {
  const corners = [
    rotatePoint(page.rotation, page, { x: box.minX, y: box.minY }),
    rotatePoint(page.rotation, page, { x: box.maxX, y: box.minY }),
    rotatePoint(page.rotation, page, { x: box.maxX, y: box.maxY }),
    rotatePoint(page.rotation, page, { x: box.minX, y: box.maxY }),
  ]
  const shownWidth = page.rotation === 90 || page.rotation === 270 ? page.height : page.width
  const shownHeight = page.rotation === 90 || page.rotation === 270 ? page.width : page.height
  const left = Math.max(0, Math.min(...corners.map((p) => p.x)) - pad)
  const top = Math.max(0, Math.min(...corners.map((p) => p.y)) - pad)
  const right = Math.min(shownWidth, Math.max(...corners.map((p) => p.x)) + pad)
  const bottom = Math.min(shownHeight, Math.max(...corners.map((p) => p.y)) + pad)
  const width = right - left
  const height = bottom - top
  if (!(width >= 1) || !(height >= 1)) return null
  const pixelsPerUnit = Math.min(PICTURE_PPU, PICTURE_MAX_SIDE / Math.max(width, height))
  return {
    origin: { x: left, y: top },
    width,
    height,
    pixelsPerUnit,
    pixelWidth: Math.max(1, Math.min(PICTURE_MAX_SIDE, Math.round(width * pixelsPerUnit))),
    pixelHeight: Math.max(1, Math.min(PICTURE_MAX_SIDE, Math.round(height * pixelsPerUnit))),
  }
}

// "<PDF name> page <N>.png". WHY the clean name: a slash or a colon in a file
// name breaks Save to Files.
export function pictureFileName(pdfName: string, pageNumber: number): string {
  const base = pdfName.replace(/\.pdf$/i, "").replace(/[\\/:*?"<>|]/g, " ").replace(/\s+/g, " ").trim() || "x-pdf"
  return `${base} page ${pageNumber}.png`
}
