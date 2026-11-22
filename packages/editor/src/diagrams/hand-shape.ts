import type { FlatPoints } from "../ink/point-codec"
import { minAreaRect, normalizeAxes, type DetectedShape, type Pt } from "../ink/shape-detect"
import { HAND_HIGHLIGHT_OPACITY, handWidth, itemPoints, newItem, type HandStyle, type Pt as Point, type SceneItem, type Stamp } from "./hand-line"

// A hold at the end of a stroke makes a clean shape (Q-A 2:3.3 line 5). On a PDF
// the shape is a stroke with many points. In a diagram it is a normal Excalidraw
// element, so the user can move it and resize it with the handles. Pure code.
//
// - A straight line becomes an element "line" with two points.
// - A box becomes an element "rectangle", also when it is turned.
// - An oval becomes an element "ellipse". A circle is an ellipse with equal sides.

function pairs(points: FlatPoints): Pt[] {
  const list: Pt[] = []
  for (let i = 0; i + 1 < points.length; i += 2) list.push({ x: points[i] as number, y: points[i + 1] as number })
  return list
}

// WHY an angle of 0 for a flat shape: the box that fits the points can come
// with any quarter turn. An element that turns by a quarter shows the same but
// is hard to edit.
function boxElement(type: "rectangle" | "ellipse", points: FlatPoints, stamp: Stamp): SceneItem | null {
  const rect = minAreaRect(pairs(points))
  if (!rect) return null
  const axes = normalizeAxes(rect.hx, rect.hy, rect.angle)
  const item = newItem(stamp, type, rect.cx - axes.hx, rect.cy - axes.hy)
  item.width = axes.hx * 2
  item.height = axes.hy * 2
  item.angle = Math.abs(axes.angle) < 1e-6 ? 0 : (axes.angle + Math.PI * 2) % (Math.PI * 2)
  return item
}

function lineElement(points: FlatPoints, stamp: Stamp): SceneItem | null {
  if (points.length < 4) return null
  const x = points[0] as number
  const y = points[1] as number
  const dx = (points[points.length - 2] as number) - x
  const dy = (points[points.length - 1] as number) - y
  const item = newItem(stamp, "line", x, y)
  const line: Point[] = [
    [0, 0],
    [dx, dy],
  ]
  item.points = line
  item.width = Math.abs(dx)
  item.height = Math.abs(dy)
  item.lastCommittedPoint = null
  item["startBinding"] = null
  item["endBinding"] = null
  item["startArrowhead"] = null
  item["endArrowhead"] = null
  item["polygon"] = false
  return item
}

// WHY a mark: the x-pdf eraser removes a shape that the pen made, but never a
// box, an arrow or a line of the Excalidraw tools (Q-A 2:7.3). The mark sits in
// customData, which Excalidraw keeps on a move, a resize, a copy and a load.
export const PEN_SHAPE_MARK = "xPdfPenShape"

const PEN_SHAPE_TYPES = new Set(["rectangle", "ellipse", "line"])

export function isPenShape(item: Pick<SceneItem, "type" | "isDeleted"> & { customData?: unknown }): boolean {
  const data = item.customData as Record<string, unknown> | undefined
  return PEN_SHAPE_TYPES.has(item.type) && !item.isDeleted && data?.[PEN_SHAPE_MARK] === true
}

const ELLIPSE_STEPS = 48

// The outline of a pen shape in scene points, with the turn applied. A box and
// an oval give a closed loop. Excalidraw turns a box around its middle.
export function shapeOutline(item: Pick<SceneItem, "type" | "x" | "y" | "width" | "height" | "angle" | "points">): FlatPoints {
  if (item.type === "line") return itemPoints(item)
  const cx = item.x + item.width / 2
  const cy = item.y + item.height / 2
  const rx = item.width / 2
  const ry = item.height / 2
  const local: Pt[] =
    item.type === "ellipse"
      ? Array.from({ length: ELLIPSE_STEPS + 1 }, (_, i) => {
          const t = (i / ELLIPSE_STEPS) * Math.PI * 2
          return { x: rx * Math.cos(t), y: ry * Math.sin(t) }
        })
      : [
          { x: -rx, y: -ry },
          { x: rx, y: -ry },
          { x: rx, y: ry },
          { x: -rx, y: ry },
          { x: -rx, y: -ry },
        ]
  const cos = Math.cos(item.angle || 0)
  const sin = Math.sin(item.angle || 0)
  return local.flatMap((p) => [cx + p.x * cos - p.y * sin, cy + p.x * sin + p.y * cos])
}

// The element of a detected shape, with the color and the width of the stroke.
export function shapeItem(shape: DetectedShape, style: HandStyle, stamp: Stamp): SceneItem | null {
  const item = shape.kind === "line" ? lineElement(shape.points, stamp) : boxElement(shape.kind === "box" ? "rectangle" : "ellipse", shape.points, stamp)
  if (!item) return null
  item.customData = { [PEN_SHAPE_MARK]: true }
  item.strokeColor = style.color
  // WHY handWidth and not strokeWidthFor: a rectangle, an ellipse and a line
  // draw their strokeWidth as it is. Only a freedraw line scales it.
  item.strokeWidth = Math.round(handWidth(style.width) * 1000) / 1000
  item.opacity = style.tool === "highlighter" ? HAND_HIGHLIGHT_OPACITY : 100
  return item
}
