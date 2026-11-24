import type { FlatPoints } from "./point-codec"
import { boxPoints, densePoints, ellipsePoints, snapAngle, type Pt, type ShapeFrame } from "./shape-detect"

// Resize after hold to shape (unit 4.12, Q-A 2:12.4). Pure code.
//
// After the snap the pen stays down. A move of the pen changes the shape until the lift:
// - A box, a circle or an oval grows or shrinks around its center. The ratio of its
//   sides and its angle stay. WHY: a square must stay a square (Q-A 2:12.4 line 1).
//   The user did not pick "also turn it", so the angle never changes.
// - A line keeps its start. Its other end follows the pen, with the snap of 3 degrees.
//
// All positions are in page units, or scene units in a diagram. `scale` is the CSS px
// for one unit. A limit that a person judges on the screen is in screen px.

// The pen must move more than this from the place of the snap before the shape changes.
// WHY 4: the same slop as the hold (hold-detector.ts). A shaky hand changes nothing.
export const RESIZE_START_PX = 4

// The shortest side of a resized shape, in screen px. WHY: a scale of 0 would write a
// dot, and a scale below 0 does not exist. A shape under about the width of a thick
// line is a blob, so the pen cannot shrink a shape below this. WHY 12: it is 3 times
// the dead zone, and a pen mark of 12 px is still a small circle.
export const MIN_RESIZE_PX = 12

// The gap between two points of a distance that is too small to divide.
const TINY = 1e-6

// The scale factor, kept above the minimum size. A shape that is already smaller than
// the minimum (a zoom change) never grows by the first move.
function limitedFactor(factor: number, shortSide: number, scale: number): number {
  const least = Math.min(1, MIN_RESIZE_PX / Math.max(shortSide * scale, TINY))
  return Number.isFinite(factor) ? Math.max(factor, least) : 1
}

function about(center: Pt, point: Pt, factor: number): Pt {
  return { x: center.x + (point.x - center.x) * factor, y: center.y + (point.y - center.y) * factor }
}

// The shape that the pen position `pen` gives, when the snap happened with the pen at
// `anchor`. The base frame never changes, so the pen back at `anchor` gives the first shape.
export function resizedFrame(frame: ShapeFrame, anchor: Pt, pen: Pt, scale: number): ShapeFrame {
  if (frame.kind === "line") {
    // WHY the move of the pen and not its place: the end of a snapped line is not under
    // the pen (the snap turns the line around its middle), so the first move must not jump.
    const dx = frame.to.x + (pen.x - anchor.x) - frame.from.x
    const dy = frame.to.y + (pen.y - anchor.y) - frame.from.y
    const length = Math.hypot(dx, dy)
    const first = Math.hypot(frame.to.x - frame.from.x, frame.to.y - frame.from.y)
    const angle = length > TINY ? snapAngle(Math.atan2(dy, dx)) : Math.atan2(frame.to.y - frame.from.y, frame.to.x - frame.from.x)
    const kept = Math.max(length, Math.min(first, MIN_RESIZE_PX / scale))
    return { kind: "line", from: frame.from, to: { x: frame.from.x + Math.cos(angle) * kept, y: frame.from.y + Math.sin(angle) * kept } }
  }
  const center = frame.kind === "box" ? { x: frame.rect.cx, y: frame.rect.cy } : { x: frame.ellipse.cx, y: frame.ellipse.cy }
  const before = Math.hypot(anchor.x - center.x, anchor.y - center.y)
  // WHY: a pen at the center gives no ratio. The shape stays as it is.
  if (before <= TINY) return frame
  const ratio = Math.hypot(pen.x - center.x, pen.y - center.y) / before
  if (frame.kind === "box") {
    const factor = limitedFactor(ratio, 2 * Math.min(frame.rect.hx, frame.rect.hy), scale)
    return { ...frame, rect: { ...frame.rect, hx: frame.rect.hx * factor, hy: frame.rect.hy * factor }, first: about(center, frame.first, factor) }
  }
  const factor = limitedFactor(ratio, 2 * Math.min(frame.ellipse.a, frame.ellipse.b), scale)
  return { ...frame, ellipse: { ...frame.ellipse, a: frame.ellipse.a * factor, b: frame.ellipse.b * factor }, first: about(center, frame.first, factor) }
}

// The points of a frame. `dense` false gives the corners of a box and the two ends of a
// line. WHY: the live shape goes to the other screens at each frame, and a box of the
// whole page has thousands of dense points. A line through the corners looks the same.
// The saved stroke is dense, like every shape that hold to shape makes (SHAPE_SPACING).
export function framePoints(frame: ShapeFrame, dense: boolean): FlatPoints {
  const spacing = dense ? undefined : Infinity
  if (frame.kind === "line") return densePoints(frame.from, frame.to, spacing)
  if (frame.kind === "box") return boxPoints(frame.rect, frame.first, frame.clockwise, spacing)
  return ellipsePoints(frame.ellipse, frame.first, frame.clockwise)
}

// The state of one resize, from the snap to the lift.
export class ShapeResize {
  private moved = false
  private latest: ShapeFrame | null = null

  // `anchor` is where the pen was at the snap.
  constructor(
    private readonly base: ShapeFrame,
    private readonly anchor: Pt,
  ) {}

  // The new live points for the pen at (x, y), or null when the shape stays as it is.
  move(x: number, y: number, scale: number): FlatPoints | null {
    if (!(scale > 0) || !Number.isFinite(x) || !Number.isFinite(y)) return null
    // WHY a latch: once the pen left the dead zone, the shape follows it, also when
    // the pen comes back near the start. The pen at the start gives the first size.
    if (!this.moved) {
      if (Math.hypot(x - this.anchor.x, y - this.anchor.y) * scale <= RESIZE_START_PX) return null
      this.moved = true
    }
    this.latest = resizedFrame(this.base, this.anchor, { x, y }, scale)
    return framePoints(this.latest, false)
  }

  // True when the pen changed the shape.
  get changed(): boolean {
    return this.latest !== null
  }

  // The dense points of the last shape, for the saved stroke. Null when nothing changed.
  finalPoints(): FlatPoints | null {
    return this.latest ? framePoints(this.latest, true) : null
  }
}
