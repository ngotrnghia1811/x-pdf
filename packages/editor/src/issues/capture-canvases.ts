// The canvases in the picture of a visual issue (unit 4.12 part D, Q-A 2:12.6).
//
// html-to-image copies each <canvas> of the page with toDataURL(). A canvas that cannot give its
// pixels (over the canvas memory of an iPad, or a canvas that throws) gives "data:," and the copy
// is an empty canvas. The page then shows no PDF page and no ink in the picture. This file
// - counts the copies and the empty copies, for the client log line,
// - keeps the capture alive when toDataURL throws, and
// - paints a canvas with an empty copy straight from the live canvas onto the picture.
// The first and the second part are pure and have unit tests. The third needs a browser.

export interface CanvasLike {
  width: number
  height: number
}

export interface CopyStats<T extends CanvasLike> {
  // Canvases with pixels that were copied. A canvas of 0 x 0 px has nothing to copy and is not counted.
  copied: number
  // Copies that came out empty, with the canvases.
  empty: number
  failed: T[]
}

export interface CopyWatch<T extends CanvasLike> {
  stats: CopyStats<T>
  stop(): void
}

// Wraps toDataURL of `proto` until `stop()`. WHY a wrapper and not an option of html-to-image:
// the library has no hook for the result of a canvas copy. The wrapper never changes a result. It
// only turns a throw into "data:,", which the library handles as an empty canvas.
// WHY the type of `this`: the wrapper runs for every canvas of the page.
export function watchCopies<T extends CanvasLike>(proto: { toDataURL: (this: T, ...args: never[]) => string }): CopyWatch<T> {
  const original = proto.toDataURL
  const stats: CopyStats<T> = { copied: 0, empty: 0, failed: [] }
  proto.toDataURL = function (this: T, ...args: never[]): string {
    const hasPixels = this.width > 0 && this.height > 0
    let url: string
    try {
      url = original.apply(this, args)
    } catch {
      url = "data:,"
    }
    if (hasPixels) {
      stats.copied += 1
      if (url === "data:," || url === "") {
        stats.empty += 1
        stats.failed.push(this)
      }
    }
    return url
  }
  return {
    stats,
    stop() {
      proto.toDataURL = original
    },
  }
}

export interface Box {
  left: number
  top: number
  right: number
  bottom: number
}

// The part of `box` that lies inside every clip box. Null when nothing is left.
export function clipTo(box: Box, clips: readonly Box[]): Box | null {
  let result = box
  for (const clip of clips) {
    result = { left: Math.max(result.left, clip.left), top: Math.max(result.top, clip.top), right: Math.min(result.right, clip.right), bottom: Math.min(result.bottom, clip.bottom) }
  }
  return result.right > result.left && result.bottom > result.top ? result : null
}

// Paints each failed canvas that shows in `area` straight from the live canvas onto `context`.
// `ratio` is the picture pixels for one CSS pixel. Returns the number painted.
// WHY after the picture: the live canvas has the pixels that the copy lost. It lies over parts that sit
// above it on the screen (for example the floating bar). That is a rare case, and a picture with the ink
// and a little overlap is better than a picture with no ink (Q-A 2:12.6).
export function repairCanvases(failed: readonly HTMLCanvasElement[], context: CanvasRenderingContext2D, ratio: number, area: Box, excludeAttribute: string): number {
  let painted = 0
  for (const canvas of failed) {
    try {
      if (!canvas.isConnected || canvas.closest(`[${excludeAttribute}]`)) continue
      const rect = canvas.getBoundingClientRect()
      const clips: Box[] = [area]
      for (let node = canvas.parentElement; node; node = node.parentElement) {
        const style = getComputedStyle(node)
        if (style.display === "none" || style.visibility === "hidden") continue
        if (style.overflowX !== "visible" || style.overflowY !== "visible") {
          const r = node.getBoundingClientRect()
          clips.push({ left: r.left, top: r.top, right: r.right, bottom: r.bottom })
        }
      }
      if (getComputedStyle(canvas).visibility === "hidden" || getComputedStyle(canvas).display === "none") continue
      const shown = clipTo({ left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom }, clips)
      if (!shown) continue
      context.save()
      context.beginPath()
      context.rect(shown.left * ratio, shown.top * ratio, (shown.right - shown.left) * ratio, (shown.bottom - shown.top) * ratio)
      context.clip()
      context.globalAlpha = Number(getComputedStyle(canvas).opacity) || 1
      context.drawImage(canvas, rect.left * ratio, rect.top * ratio, rect.width * ratio, rect.height * ratio)
      context.restore()
      painted += 1
    } catch {
      // A canvas that cannot be read stays out of the picture. The report still goes (Q-A 2:12.6).
      context.restore()
    }
  }
  return painted
}
