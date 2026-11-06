import { getStroke } from "perfect-freehand"

// The ink layer: two canvases on top of the PDF page.
// - `done` holds the finished strokes. It is drawn again only on a resize.
// - `live` holds the strokes in progress. Only these are drawn on each frame.
// WHY two canvases: on an old iPad (iPad mini 5, A12 chip), drawing every
// finished stroke on each frame would be slow.
//
// Points are in "page units": the page is always PAGE_UNITS wide. A resize
// or a turn of the iPad then changes only the scale, not the strokes.

export const PAGE_UNITS = 1000

export interface InkPoint {
  x: number
  y: number
  p: number // pressure from 0 to 1
}

interface Stroke {
  points: InkPoint[]
  predicted: InkPoint[] // a temporary tail that the next event replaces
}

const STROKE_OPTIONS = { size: 5, thinning: 0.6, smoothing: 0.5, streamline: 0.5 }
const INK_COLOR = "#16337a"

// The outline of a stroke as a filled shape. The curve code is the one in the
// README of perfect-freehand.
function outlinePath(outline: number[][]): Path2D {
  const path = new Path2D()
  const first = outline[0]
  if (!first) return path
  path.moveTo(first[0] as number, first[1] as number)
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i] as number[]
    const b = outline[(i + 1) % outline.length] as number[]
    path.quadraticCurveTo(a[0] as number, a[1] as number, ((a[0] as number) + (b[0] as number)) / 2, ((a[1] as number) + (b[1] as number)) / 2)
  }
  path.closePath()
  return path
}

export class Ink {
  // True: perfect-freehand makes the width from the speed. False: from the pressure.
  simulatePressure = true

  private readonly finished: Stroke[] = []
  private readonly active = new Map<string, Stroke>()
  private readonly doneCtx: CanvasRenderingContext2D
  private readonly liveCtx: CanvasRenderingContext2D
  private scale = 1 // device pixels per page unit
  private liveDirty = false
  private total = 0

  constructor(
    private readonly done: HTMLCanvasElement,
    private readonly live: HTMLCanvasElement,
  ) {
    const doneCtx = done.getContext("2d")
    const liveCtx = live.getContext("2d")
    if (!doneCtx || !liveCtx) throw new Error("The browser gives no 2D canvas.")
    this.doneCtx = doneCtx
    this.liveCtx = liveCtx
  }

  // The number of strokes that the user finished since the page opened.
  // "Clear" does not reset it.
  get strokeCount(): number {
    return this.total
  }

  has(key: string): boolean {
    return this.active.has(key)
  }

  // Sets the canvas size in CSS pixels. `dpr` is the pixel ratio of the screen.
  resize(cssWidth: number, cssHeight: number, dpr: number): void {
    for (const canvas of [this.done, this.live]) {
      canvas.width = Math.round(cssWidth * dpr)
      canvas.height = Math.round(cssHeight * dpr)
      canvas.style.width = `${cssWidth}px`
      canvas.style.height = `${cssHeight}px`
    }
    this.scale = (cssWidth * dpr) / PAGE_UNITS
    this.drawFinished()
    this.liveDirty = true
  }

  begin(key: string, point: InkPoint): void {
    this.active.set(key, { points: [point], predicted: [] })
    this.liveDirty = true
  }

  extend(key: string, points: InkPoint[], predicted: InkPoint[]): void {
    const stroke = this.active.get(key)
    if (!stroke) return
    stroke.points.push(...points)
    stroke.predicted = predicted
    this.liveDirty = true
  }

  // The pen lifted. The stroke moves from the live canvas to the done canvas.
  end(key: string): void {
    const stroke = this.active.get(key)
    if (!stroke) return
    this.active.delete(key)
    stroke.predicted = []
    this.finished.push(stroke)
    this.total += 1
    this.paint(this.doneCtx, stroke, true)
    this.liveDirty = true
  }

  clear(): void {
    this.finished.length = 0
    this.active.clear()
    this.drawFinished()
    this.liveDirty = true
  }

  // Draws the strokes in progress. The page calls it from requestAnimationFrame.
  render(): void {
    if (!this.liveDirty) return
    this.liveDirty = false
    this.liveCtx.setTransform(1, 0, 0, 1, 0, 0)
    this.liveCtx.clearRect(0, 0, this.live.width, this.live.height)
    for (const stroke of this.active.values()) this.paint(this.liveCtx, stroke, false)
  }

  private drawFinished(): void {
    this.doneCtx.setTransform(1, 0, 0, 1, 0, 0)
    this.doneCtx.clearRect(0, 0, this.done.width, this.done.height)
    for (const stroke of this.finished) this.paint(this.doneCtx, stroke, true)
  }

  private paint(ctx: CanvasRenderingContext2D, stroke: Stroke, last: boolean): void {
    ctx.setTransform(this.scale, 0, 0, this.scale, 0, 0)
    const input = [...stroke.points, ...stroke.predicted].map((p) => ({ x: p.x, y: p.y, pressure: p.p }))
    const outline = getStroke(input, { ...STROKE_OPTIONS, simulatePressure: this.simulatePressure, last })
    ctx.fillStyle = INK_COLOR
    ctx.fill(outlinePath(outline))
  }
}
