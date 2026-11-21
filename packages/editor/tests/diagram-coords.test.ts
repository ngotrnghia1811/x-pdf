import { describe, expect, it } from "vitest"
import { toLayer, toScene, toScreen, type SceneView } from "../src/diagrams/diagram-coords"

// Unit 4.9: the place of a pen contact in the scene of a diagram.

const view: SceneView = { offsetLeft: 20, offsetTop: 100, scrollX: -50, scrollY: 30, zoom: 2 }

describe("diagram coordinates", () => {
  it("turns a screen point into a scene point", () => {
    // (220 - 20) / 2 - (-50) = 150 and (300 - 100) / 2 - 30 = 70
    expect(toScene(view, 220, 300)).toEqual([150, 70])
  })

  it("turns a scene point back into the same screen point", () => {
    const [x, y] = toScene(view, 333, 444)
    const [sx, sy] = toScreen(view, x, y)
    expect(sx).toBeCloseTo(333, 9)
    expect(sy).toBeCloseTo(444, 9)
  })

  it("keeps the scene point at zoom 1 with no scroll", () => {
    const flat: SceneView = { offsetLeft: 0, offsetTop: 0, scrollX: 0, scrollY: 0, zoom: 1 }
    expect(toScene(flat, 12, 34)).toEqual([12, 34])
  })

  it("puts a point on the layer with the scale and the scroll, not the offset", () => {
    // The layer covers the stage, so its origin is the offset of the stage.
    expect(toLayer(view, 0, 0)).toEqual([-100, 60])
    const [lx, ly] = toLayer(view, 150, 70)
    expect([lx + view.offsetLeft, ly + view.offsetTop]).toEqual(toScreen(view, 150, 70))
  })
})
