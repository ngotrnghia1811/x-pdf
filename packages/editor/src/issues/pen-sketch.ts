import type { FlatPoints } from "../ink/point-codec"
import { paintLine } from "../viewer/ink-paint"

// The red pen of the visual issue editor (Q-A 2:10.3 line 4). Even width, round ends
// and round corners: the same round-pen line as the ink of x-pdf (Q-A 5.2, Q-A 23.3).
// The stylus sends no pressure, so the width never changes inside a stroke.

export const PEN_COLOR = "#ef4444"
// WHY CSS pixels: the pen has the same width on the screen at any size of the shown picture.
export const PEN_SCREEN_WIDTH = 3

export interface SketchStroke {
  // The width in pixels of the picture.
  width: number
  points: FlatPoints
}

export class PenSketch {
  private list: SketchStroke[] = []
  private open = false

  get strokes(): readonly SketchStroke[] {
    return this.list
  }

  get count(): number {
    return this.list.length
  }

  begin(x: number, y: number, width: number): void {
    this.list.push({ width, points: [x, y] })
    this.open = true
  }

  extend(x: number, y: number): void {
    const stroke = this.list[this.list.length - 1]
    if (!this.open || !stroke) return
    const n = stroke.points.length
    if (stroke.points[n - 2] === x && stroke.points[n - 1] === y) return
    stroke.points.push(x, y)
  }

  end(): void {
    this.open = false
  }

  undo(): void {
    this.open = false
    this.list.pop()
  }

  clear(): void {
    this.open = false
    this.list = []
  }
}

// Draws the strokes on a canvas. `scale` is the size of the canvas against the picture.
export function paintSketch(ctx: CanvasRenderingContext2D, strokes: readonly SketchStroke[], scale: number): void {
  for (const stroke of strokes) {
    paintLine(
      ctx,
      stroke.points.map((value) => value * scale),
      stroke.width * scale,
      PEN_COLOR,
      false,
    )
  }
}
