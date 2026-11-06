// Stores the points of a stroke in a compact form.
//
// WHY: a Yjs document never shrinks, and the iPad mini 5 keeps every stroke
// of a file in memory. A plain array of numbers costs about 9 bytes for each
// number. This form costs about 1 to 2 bytes.
//
// The form: each coordinate is rounded to 0.01 page units and kept as an
// integer. Each point stores the change from the point before it (x and y in
// turn). Each change is a zigzag varint (small positive and negative numbers
// take one byte).

export const POINT_STEP = 0.01

// A flat list of points: x0, y0, x1, y1, ...
export type FlatPoints = number[]

function pushVarint(out: number[], value: number): void {
  // Zigzag: 0, -1, 1, -2, 2 become 0, 1, 2, 3, 4.
  let n = value < 0 ? -2 * value - 1 : 2 * value
  while (n >= 0x80) {
    out.push((n % 0x80) | 0x80)
    n = Math.floor(n / 0x80)
  }
  out.push(n)
}

export function encodePoints(points: FlatPoints): Uint8Array {
  if (points.length % 2 !== 0) throw new Error("A point list must hold pairs of numbers.")
  const out: number[] = []
  let lastX = 0
  let lastY = 0
  for (let i = 0; i < points.length; i += 2) {
    const x = Math.round((points[i] as number) / POINT_STEP)
    const y = Math.round((points[i + 1] as number) / POINT_STEP)
    pushVarint(out, x - lastX)
    pushVarint(out, y - lastY)
    lastX = x
    lastY = y
  }
  return Uint8Array.from(out)
}

export function decodePoints(bytes: Uint8Array): FlatPoints {
  const values: number[] = []
  let n = 0
  let factor = 1
  for (const byte of bytes) {
    n += (byte & 0x7f) * factor
    if (byte & 0x80) {
      factor *= 0x80
      continue
    }
    values.push(n % 2 === 0 ? n / 2 : -(n + 1) / 2)
    n = 0
    factor = 1
  }
  if (factor !== 1 || values.length % 2 !== 0) throw new Error("The point data is cut off.")
  const points: FlatPoints = []
  let x = 0
  let y = 0
  for (let i = 0; i < values.length; i += 2) {
    x += values[i] as number
    y += values[i + 1] as number
    // WHY the division: a multiply by 0.01 gives values such as 1.2300000000000002.
    points.push(x / 100, y / 100)
  }
  return points
}
