import type { PictureItem } from "../ink/picture-item"
import { decodePicture } from "./picture-decode"

type Decoded = Awaited<ReturnType<typeof decodePicture>>
// WHY 16 million pixels: decoded photos must leave room for PDF canvases on mini 5.
const MAX_PIXELS = 16 * 1024 * 1024

export class PictureCache {
  private readonly ready = new Map<string, Decoded>()
  private readonly pending = new Map<string, Promise<void>>()
  private readonly missing = new Set<string>()
  private readonly listeners = new Set<() => void>()
  private pixels = 0
  private dead = false
  private queue: Promise<void> = Promise.resolve()

  constructor(private readonly load: (sha: string) => Promise<Uint8Array | null>) {}

  onChange(run: () => void): () => void {
    this.listeners.add(run)
    return () => this.listeners.delete(run)
  }

  arrived(): void {
    this.missing.clear()
    for (const run of this.listeners) run()
  }

  // WHY a queue: paint each picture before another decode can evict its bitmap.
  // A page keeps its painted pixels even after the decoded bitmap leaves the cache.
  draw(ctx: CanvasRenderingContext2D, item: PictureItem, current: () => boolean = () => true, full = false): Promise<void> {
    const matrix = ctx.getTransform()
    const next = this.queue.then(async () => {
      if (this.dead || !current()) return
      await this.request(item.sha256)
      if (this.dead || !current()) return
      ctx.save()
      ctx.setTransform(matrix)
      this.paint(ctx, item, full)
      ctx.restore()
    })
    this.queue = next.catch(() => undefined)
    return next
  }

  private request(sha: string): Promise<void> {
    if (this.dead || this.ready.has(sha) || this.missing.has(sha)) return Promise.resolve()
    const old = this.pending.get(sha)
    if (old) return old
    const pending = this.open(sha).catch(() => { this.missing.add(sha) }).finally(() => this.pending.delete(sha))
    this.pending.set(sha, pending)
    return pending
  }

  private async open(sha: string): Promise<void> {
    const bytes = await this.load(sha)
    if (!bytes || this.dead) { this.missing.add(sha); return }
    const decoded = await decodePicture(new Blob([bytes as Uint8Array<ArrayBuffer>]))
    if (this.dead) { decoded.close(); return }
    this.ready.set(sha, decoded)
    this.pixels += decoded.width * decoded.height
    while (this.pixels > MAX_PIXELS && this.ready.size > 1) {
      const first = this.ready.entries().next().value
      if (!first) break
      this.ready.delete(first[0])
      this.pixels -= first[1].width * first[1].height
      first[1].close()
    }
  }

  paint(ctx: CanvasRenderingContext2D, item: PictureItem, full = false): void {
    const decoded = this.ready.get(item.sha256)
    if (!decoded) {
      ctx.fillStyle = "#eeeeee"
      ctx.fillRect(item.x, item.y, item.w, item.h)
      ctx.save()
      ctx.beginPath()
      ctx.rect(item.x, item.y, item.w, item.h)
      ctx.clip()
      ctx.fillStyle = "#666666"
      ctx.font = "10px sans-serif"
      ctx.textAlign = "center"
      ctx.fillText("Picture not on this device yet", item.x + item.w / 2, item.y + item.h / 2, Math.max(1, item.w - 8))
      ctx.restore()
      return
    }
    this.ready.delete(item.sha256)
    this.ready.set(item.sha256, decoded)
    const [x0, y0, x1, y1] = full ? [0, 0, 1, 1] as const : item.crop
    ctx.drawImage(decoded.source, x0 * decoded.width, y0 * decoded.height, (x1 - x0) * decoded.width, (y1 - y0) * decoded.height, item.x, item.y, item.w, item.h)
  }

  destroy(): void {
    this.dead = true
    for (const decoded of this.ready.values()) decoded.close()
    this.ready.clear()
    this.listeners.clear()
    this.pixels = 0
  }
}
