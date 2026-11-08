import { cropPicture, fullPicture, type Crop, type PictureItem } from "../ink/picture-item"
import type { ItemFields } from "../ink/item-store"
import { rotationMatrix } from "../pages/rotation"
import type { PageColumn } from "./page-column"
import type { PictureCache } from "./picture-cache"

export class PictureCrop {
  private item: PictureItem | null = null
  private key = ""
  private crop: Crop = [0, 0, 1, 1]
  private readonly layer = document.createElement("div")
  private readonly full = document.createElement("canvas")
  private readonly frame = document.createElement("div")
  private readonly done = document.createElement("button")
  private stopCache: (() => void) | undefined
  private version = 0

  constructor(private readonly column: PageColumn, private readonly cache: PictureCache, private readonly save: (key: string, id: string, fields: ItemFields) => void) {
    this.layer.className = "picture-crop"
    this.layer.addEventListener("pointerdown", (event) => event.stopPropagation())
    this.layer.hidden = true
    this.full.className = "crop-full"
    this.frame.className = "crop-frame"
    for (const edge of [0, 1, 2, 3]) {
      const handle = document.createElement("button")
      handle.type = "button"
      handle.className = "crop-edge"
      handle.dataset["edge"] = String(edge)
      handle.setAttribute("aria-label", `Crop ${["left", "top", "right", "bottom"][edge]} edge`)
      let dragging = false
      handle.addEventListener("pointerdown", (event) => {
        event.preventDefault()
        event.stopPropagation()
        dragging = true
        handle.setPointerCapture(event.pointerId)
      })
      handle.addEventListener("pointermove", (event) => {
        if (!dragging || !this.item) return
        const point = this.column.pagePoint(event.clientX, event.clientY, this.column.indexOfKey(this.key))
        if (!point) return
        const full = fullPicture(this.item)
        const value = edge % 2 === 0 ? (point.x - full.x) / full.w : (point.y - full.y) / full.h
        const opposite = this.crop[(edge + 2) % 4] as number
        this.crop[edge] = edge < 2 ? Math.max(0, Math.min(opposite - 0.02, value)) : Math.min(1, Math.max(opposite + 0.02, value))
        this.place()
      })
      const end = (): void => { dragging = false }
      handle.addEventListener("pointerup", end)
      handle.addEventListener("pointercancel", end)
      this.frame.append(handle)
    }
    this.done.type = "button"
    this.done.textContent = "Done"
    this.done.className = "crop-done"
    this.done.dataset["action"] = "crop-done"
    this.done.addEventListener("click", () => {
      const item = this.item
      if (!item) return
      const crop = this.crop
      const key = this.key
      this.cancel()
      if (crop.some((v, i) => v !== item.crop[i])) this.save(key, item.id, cropPicture(item, crop))
    })
    this.layer.append(this.full, this.frame, this.done)
  }

  open(parent: HTMLElement, key: string, item: PictureItem): void {
    this.cancel()
    this.item = item
    this.key = key
    this.crop = [...item.crop]
    parent.append(this.layer)
    parent.classList.add("cropping")
    this.layer.hidden = false
    const outside = (event: PointerEvent): void => {
      if (event.target instanceof Node && this.layer.contains(event.target)) return
      event.preventDefault()
      event.stopPropagation()
      this.cancel()
    }
    const escape = (event: KeyboardEvent): void => {
      if (event.key !== "Escape") return
      event.preventDefault()
      event.stopImmediatePropagation()
      this.cancel()
    }
    window.addEventListener("pointerdown", outside, true)
    window.addEventListener("keydown", escape, true)
    this.stopCache = this.cache.onChange(() => this.place())
    this.cleanup = () => {
      window.removeEventListener("pointerdown", outside, true)
      window.removeEventListener("keydown", escape, true)
    }
    this.place()
  }

  private cleanup: (() => void) | undefined

  cancel(): void {
    this.version += 1
    this.cleanup?.()
    this.stopCache?.()
    this.cleanup = undefined
    this.stopCache = undefined
    this.item = null
    this.layer.hidden = true
    this.layer.parentElement?.classList.remove("cropping")
    this.full.width = 0
    this.full.height = 0
  }

  place(): void {
    const version = ++this.version
    const item = this.item
    const index = this.column.indexOfKey(this.key)
    const entry = this.column.surfaceAt(index)?.entry
    const rect = this.column.layout.pages[index]
    if (!item || !entry || !rect) return
    const full = fullPicture(item)
    const scale = this.column.layout.scale
    const [a, b, c, d, e, f] = rotationMatrix(entry.rotation, entry)
    const scroller = this.column.scroller
    const transform = `matrix(${a * scale},${b * scale},${c * scale},${d * scale},${(a * full.x + c * full.y + e) * scale + rect.x - scroller.scrollLeft},${(b * full.x + d * full.y + f) * scale + rect.y - scroller.scrollTop})`
    this.full.width = item.naturalWidth
    this.full.height = item.naturalHeight
    this.full.style.width = `${full.w}px`
    this.full.style.height = `${full.h}px`
    this.full.style.transform = transform
    const ctx = this.full.getContext("2d")
    if (ctx) {
      const picture = { ...item, x: 0, y: 0, w: item.naturalWidth, h: item.naturalHeight }
      void this.cache.draw(ctx, picture, () => this.version === version && this.item !== null, true)
    }
    this.frame.style.width = `${full.w}px`
    this.frame.style.height = `${full.h}px`
    this.frame.style.transform = transform
    this.frame.style.setProperty("--crop-scale", String(scale))
    const [x0, y0, x1, y1] = this.crop
    this.frame.style.clipPath = "none"
    this.frame.style.setProperty("--x0", `${x0 * 100}%`)
    this.frame.style.setProperty("--y0", `${y0 * 100}%`)
    this.frame.style.setProperty("--x1", `${x1 * 100}%`)
    this.frame.style.setProperty("--y1", `${y1 * 100}%`)
    this.layer.dataset["crop"] = this.crop.join(",")
    this.done.style.left = `${Math.max(8, Math.min(scroller.clientWidth - 80, rect.x + entry.width * scale / 2 - scroller.scrollLeft - 36))}px`
    this.done.style.top = "8px"
  }
}
