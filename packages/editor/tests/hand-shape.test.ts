import { describe, expect, it } from "vitest"
import { HAND_HIGHLIGHT_OPACITY, handWidth } from "../src/diagrams/hand-line"
import { isPenShape, PEN_SHAPE_MARK, shapeItem } from "../src/diagrams/hand-shape"
import type { DetectedShape } from "../src/ink/shape-detect"
import { stamp } from "./hand-items"

// Unit 4.9: a hold at the end of a stroke gives a normal Excalidraw element
// (Q-A 2:3.3 line 5). The user can move it and resize it with the handles.

const style = { tool: "pen" as const, color: "#c92a2a", width: 3 }

// The points of a box outline, a point every 5 units.
function outline(corners: [number, number][]): number[] {
  const out: number[] = []
  for (let i = 0; i + 1 < corners.length; i++) {
    const [ax, ay] = corners[i]!
    const [bx, by] = corners[i + 1]!
    const steps = Math.max(1, Math.round(Math.hypot(bx - ax, by - ay) / 5))
    for (let s = 0; s < steps; s++) out.push(ax + ((bx - ax) * s) / steps, ay + ((by - ay) * s) / steps)
  }
  const last = corners[corners.length - 1]!
  out.push(last[0], last[1])
  return out
}

function oval(cx: number, cy: number, rx: number, ry: number): number[] {
  const out: number[] = []
  for (let i = 0; i <= 48; i++) {
    const t = (i / 48) * Math.PI * 2
    out.push(cx + rx * Math.cos(t), cy + ry * Math.sin(t))
  }
  return out
}

describe("shape to element", () => {
  it("makes a rectangle from a box", () => {
    const shape: DetectedShape = { kind: "box", points: outline([[100, 100], [300, 100], [300, 180], [100, 180], [100, 100]]) }
    const item = shapeItem(shape, style, stamp("r"))
    expect(item?.type).toBe("rectangle")
    expect(item?.x).toBeCloseTo(100, 6)
    expect(item?.y).toBeCloseTo(100, 6)
    expect(item?.width).toBeCloseTo(200, 6)
    expect(item?.height).toBeCloseTo(80, 6)
    expect(item?.angle).toBe(0)
  })

  it("makes an ellipse from an oval", () => {
    const shape: DetectedShape = { kind: "ellipse", points: oval(200, 150, 90, 40) }
    const item = shapeItem(shape, style, stamp("e"))
    expect(item?.type).toBe("ellipse")
    // The oval has 48 sample points, so the fitted box is within half a unit.
    expect(item?.x).toBeCloseTo(110, 0)
    expect(item?.y).toBeCloseTo(110, 0)
    expect(item?.width).toBeCloseTo(180, 0)
    expect(item?.height).toBeCloseTo(80, 0)
  })

  it("makes a line of two points from a straight stroke", () => {
    const shape: DetectedShape = { kind: "line", points: [10, 20, 60, 20, 110, 70] }
    const item = shapeItem(shape, style, stamp("l"))
    expect(item?.type).toBe("line")
    expect([item?.x, item?.y]).toEqual([10, 20])
    expect(item?.points).toEqual([
      [0, 0],
      [100, 50],
    ])
    expect([item?.width, item?.height]).toEqual([100, 50])
  })

  it("keeps the turn of a box that is not flat", () => {
    const angle = Math.PI / 12
    const rotate = ([x, y]: [number, number]): [number, number] => [300 + (x - 300) * Math.cos(angle) - (y - 140) * Math.sin(angle), 140 + (x - 300) * Math.sin(angle) + (y - 140) * Math.cos(angle)]
    const corners = ([[200, 100], [400, 100], [400, 180], [200, 180], [200, 100]] as [number, number][]).map(rotate)
    const item = shapeItem({ kind: "box", points: outline(corners) }, style, stamp("t"))
    expect(item?.type).toBe("rectangle")
    expect(Math.abs(item?.angle ?? 0)).toBeGreaterThan(0.1)
    expect(Math.max(item?.width ?? 0, item?.height ?? 0)).toBeCloseTo(200, 0)
  })

  it("gives the shape the color and the width of the stroke, with no fill", () => {
    const item = shapeItem({ kind: "line", points: [0, 0, 50, 0] }, style, stamp("s"))
    expect(item).toMatchObject({ strokeColor: "#c92a2a", backgroundColor: "transparent", roughness: 0, opacity: 100 })
    // WHY handWidth: a line draws its strokeWidth as it is.
    expect(item?.strokeWidth).toBeCloseTo(handWidth(3), 3)
  })

  it("gives a highlighter shape the opacity of a highlight", () => {
    const item = shapeItem({ kind: "line", points: [0, 0, 50, 0] }, { tool: "highlighter", color: "#ffd43b", width: 12 }, stamp("h"))
    expect(item?.opacity).toBe(HAND_HIGHLIGHT_OPACITY)
  })

  it("returns null for a line with one point", () => {
    expect(shapeItem({ kind: "line", points: [1, 1] }, style, stamp("n"))).toBeNull()
  })
})

// Q-A 2:7.3: a shape from a hold carries the mark that the eraser reads.
describe("pen shape mark", () => {
  it("marks every shape that a hold makes", () => {
    const line = shapeItem({ kind: "line", points: [0, 0, 100, 0] } as DetectedShape, style, stamp())
    expect(line && isPenShape(line)).toBe(true)
    expect(line?.customData).toEqual({ [PEN_SHAPE_MARK]: true })
  })

  it("does not mark a deleted shape or another type", () => {
    const line = shapeItem({ kind: "line", points: [0, 0, 100, 0] } as DetectedShape, style, stamp())!
    expect(isPenShape({ ...line, isDeleted: true })).toBe(false)
    expect(isPenShape({ ...line, type: "arrow" })).toBe(false)
    expect(isPenShape({ ...line, customData: undefined })).toBe(false)
  })
})
