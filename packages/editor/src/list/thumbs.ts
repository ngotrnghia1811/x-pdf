import { getThumb, putThumb } from "../storage/thumb-store"
import { firstPagePicture } from "../viewer/pdf-document"

// The first-page pictures of the PDF rows (Q-A 7.5, Q-A 8.4 line 6).
//
// WHY one picture at a time, visible rows first, and a pause between two:
// pdf.js renders on the main thread of the iPad mini 5 too, and the list must
// stay smooth while you scroll. A row shows its file icon until its picture
// is ready.

// The box of a picture in the row, in CSS px at a UI scale of 100%.
export const THUMB_WIDTH = 36
export const THUMB_HEIGHT = 48
const PAUSE_MS = 60

export interface ThumbSource {
  // The bytes of the PDF, or null when they are not on this device yet.
  readBytes(sha256: string): Promise<Uint8Array | null>
}

export class ThumbQueue {
  private readonly urls = new Map<string, string>()
  private readonly failed = new Set<string>()
  // The holders that wait for a picture, by fingerprint.
  private readonly waiting = new Map<string, Set<HTMLElement>>()
  private readonly visible = new Set<string>()
  private readonly queue: string[] = []
  private busy = false
  private readonly observer: IntersectionObserver

  constructor(
    private readonly source: ThumbSource,
    root: HTMLElement,
  ) {
    this.observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const sha = (entry.target as HTMLElement).dataset["sha256"] ?? ""
          if (entry.isIntersecting) this.visible.add(sha)
          else this.visible.delete(sha)
        }
        this.pump()
      },
      { root, rootMargin: "200px 0px" },
    )
  }

  // Puts the picture of the PDF into the holder now, or when it is ready.
  attach(holder: HTMLElement, sha256: string): void {
    holder.dataset["sha256"] = sha256
    const url = this.urls.get(sha256)
    if (url) return this.fill(holder, url)
    if (this.failed.has(sha256)) return
    let set = this.waiting.get(sha256)
    if (!set) {
      set = new Set()
      this.waiting.set(sha256, set)
      this.queue.push(sha256)
    }
    set.add(holder)
    this.observer.observe(holder)
    this.pump()
  }

  // The list drew its rows again: the old holders are gone.
  forgetHolders(): void {
    this.observer.disconnect()
    this.visible.clear()
    for (const set of this.waiting.values()) set.clear()
  }

  // A PDF whose bytes arrived later can try again.
  retry(sha256: string): void {
    this.failed.delete(sha256)
  }

  private fill(holder: HTMLElement, url: string): void {
    const img = document.createElement("img")
    img.className = "thumb-img"
    img.alt = ""
    img.src = url
    holder.replaceChildren(img)
    holder.dataset["thumb"] = "1"
  }

  private next(): string | null {
    // Visible rows first, then the rest in the order of the list.
    const index = this.queue.findIndex((sha) => this.visible.has(sha) && (this.waiting.get(sha)?.size ?? 0) > 0)
    const pick = index >= 0 ? index : this.queue.findIndex((sha) => (this.waiting.get(sha)?.size ?? 0) > 0)
    if (pick < 0) return null
    return this.queue.splice(pick, 1)[0] ?? null
  }

  private pump(): void {
    if (this.busy) return
    const sha = this.next()
    if (sha === null) return
    this.busy = true
    void this.make(sha).finally(() => {
      window.setTimeout(() => {
        this.busy = false
        this.pump()
      }, PAUSE_MS)
    })
  }

  private async make(sha256: string): Promise<void> {
    let blob: Blob | null = null
    try {
      blob = await getThumb(sha256)
      if (!blob) {
        const bytes = await this.source.readBytes(sha256)
        if (!bytes) {
          // Not here yet: the row says Downloading. A later render asks again.
          this.waiting.delete(sha256)
          return
        }
        blob = await firstPagePicture(bytes, THUMB_WIDTH, THUMB_HEIGHT, Math.min(2, window.devicePixelRatio || 1) * 1.5)
        // WHY ignore an error: the row can show the picture even when
        // the storage refuses it. The device makes it again next time.
        await putThumb(sha256, blob).catch(() => undefined)
      }
    } catch {
      // WHY quiet: a picture is a help, not data. The row keeps its icon.
      this.failed.add(sha256)
      this.waiting.delete(sha256)
      return
    }
    const url = URL.createObjectURL(blob)
    this.urls.set(sha256, url)
    for (const holder of this.waiting.get(sha256) ?? []) this.fill(holder, url)
    this.waiting.delete(sha256)
  }
}
