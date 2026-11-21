// The place of the Excalidraw canvas on the screen. The scroll and the zoom
// come from the app state of Excalidraw. The offset is the rect of the stage.
// Pure code: the unit tests run it with no page.
//
// A scene point is the point in the units of the diagram. One scene unit is one
// CSS pixel at zoom 1. A scroll value is in scene units.

export interface SceneView {
  offsetLeft: number
  offsetTop: number
  scrollX: number
  scrollY: number
  zoom: number
}

// The scene point under a screen point (the same rule as Excalidraw uses).
export function toScene(view: SceneView, clientX: number, clientY: number): [number, number] {
  return [(clientX - view.offsetLeft) / view.zoom - view.scrollX, (clientY - view.offsetTop) / view.zoom - view.scrollY]
}

// The screen point of a scene point, in CSS pixels of the page.
export function toScreen(view: SceneView, x: number, y: number): [number, number] {
  return [(x + view.scrollX) * view.zoom + view.offsetLeft, (y + view.scrollY) * view.zoom + view.offsetTop]
}

// The point on the tool layer. The layer covers the stage, so its pixels start
// at the offset of the canvas: only the scale and the scroll matter.
export function toLayer(view: SceneView, x: number, y: number): [number, number] {
  return [(x + view.scrollX) * view.zoom, (y + view.scrollY) * view.zoom]
}
