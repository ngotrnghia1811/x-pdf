// The rotation of a page. Pure code.
//
// WHY the ink stays in the coordinates of the unrotated page: a rotation is
// then one number. The strokes never change, and a stroke that arrives from
// another device lands at the same place of the page on every screen.
//
// A point (x, y) on the unrotated page of size (width, height) is shown at
// rotatePoint(...). The rotation turns the page clockwise.

export type Rotation = 0 | 90 | 180 | 270

export interface Point {
  x: number
  y: number
}

export interface Size {
  width: number
  height: number
}

// A canvas transform: [a, b, c, d, e, f] as in CanvasRenderingContext2D.
export type Matrix = [number, number, number, number, number, number]

export function readRotation(value: unknown): Rotation {
  return value === 90 || value === 180 || value === 270 ? value : 0
}

export function turn(rotation: Rotation, quarterTurns: number): Rotation {
  const steps = (((rotation / 90 + quarterTurns) % 4) + 4) % 4
  return (steps * 90) as Rotation
}

// The size of the page as shown.
export function shownSize(size: Size, rotation: Rotation): Size {
  return rotation === 90 || rotation === 270 ? { width: size.height, height: size.width } : { width: size.width, height: size.height }
}

// From the unrotated page to the shown page.
export function rotatePoint(rotation: Rotation, size: Size, p: Point): Point {
  if (rotation === 90) return { x: size.height - p.y, y: p.x }
  if (rotation === 180) return { x: size.width - p.x, y: size.height - p.y }
  if (rotation === 270) return { x: p.y, y: size.width - p.x }
  return p
}

// From the shown page back to the unrotated page.
export function unrotatePoint(rotation: Rotation, size: Size, p: Point): Point {
  if (rotation === 90) return { x: p.y, y: size.height - p.x }
  if (rotation === 180) return { x: size.width - p.x, y: size.height - p.y }
  if (rotation === 270) return { x: size.width - p.y, y: p.x }
  return p
}

// The canvas transform of rotatePoint, in page units.
export function rotationMatrix(rotation: Rotation, size: Size): Matrix {
  if (rotation === 90) return [0, 1, -1, 0, size.height, 0]
  if (rotation === 180) return [-1, 0, 0, -1, size.width, size.height]
  if (rotation === 270) return [0, -1, 1, 0, 0, size.width]
  return [1, 0, 0, 1, 0, 0]
}
