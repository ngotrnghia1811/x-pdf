import type { PageItem } from "./page-items"
import type { Point, Size } from "../pages/rotation"

export type Crop = [number, number, number, number]
export interface PictureItem extends PageItem {
  kind: "pic"
  sha256: string
  h: number
  crop: Crop
  naturalWidth: number
  naturalHeight: number
  device: string
}

export function isPicture(item: PageItem): item is PictureItem {
  return item.kind === "pic"
}

export function validCrop(value: unknown): value is Crop {
  return Array.isArray(value) && value.length === 4 && value.every((v) => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1) && value[0] < value[2] && value[1] < value[3]
}

export function shrinkPicture(size: Size): Size {
  const factor = Math.min(1, 2048 / Math.max(size.width, size.height))
  return { width: Math.max(1, Math.round(size.width * factor)), height: Math.max(1, Math.round(size.height * factor)) }
}

export function fitPicture(natural: Size, page: Size, at: Point = { x: page.width / 2, y: page.height / 2 }): { x: number; y: number; w: number; h: number } {
  const factor = Math.min(page.width / 2 / natural.width, page.height / 2 / natural.height)
  const w = natural.width * factor
  const h = natural.height * factor
  return { x: Math.max(0, Math.min(page.width - w, at.x - w / 2)), y: Math.max(0, Math.min(page.height - h, at.y - h / 2)), w, h }
}

// WHY the full frame: crop changes the visible edges, not the scale of the pixels.
// A later crop can recover every part of the stored picture (Q-A 17.3).
export function fullPicture(item: PictureItem): { x: number; y: number; w: number; h: number } {
  const [x0, y0, x1, y1] = item.crop
  const w = item.w / (x1 - x0)
  const h = item.h / (y1 - y0)
  return { x: item.x - x0 * w, y: item.y - y0 * h, w, h }
}

export function cropPicture(item: PictureItem, crop: Crop): Pick<PictureItem, "x" | "y" | "w" | "h" | "crop"> {
  const full = fullPicture(item)
  return { x: full.x + crop[0] * full.w, y: full.y + crop[1] * full.h, w: (crop[2] - crop[0]) * full.w, h: (crop[3] - crop[1]) * full.h, crop: [...crop] }
}
