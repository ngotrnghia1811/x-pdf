import { createHash } from "node:crypto"

// The PNG helpers that the figure steps of the editor check and of the Mac app check share (unit 4.14).
// WHY a page decode: a PNG is read in the browser the same way x-pdf draws it, with no extra package.

export const sha = (bytes) => createHash("sha256").update(bytes).digest("hex")
export const sizeOf = (png) => ({ width: png.readUInt32BE(16), height: png.readUInt32BE(20) })
export const near = (got, want, tolerance = 3) => got.length >= 3 && want.every((value, index) => Math.abs(got[index] - value) <= tolerance)
export const sum = (color) => color[0] + color[1] + color[2]

// The pixels of a PNG, read in the page: the size, the pixels at the points, and the darkest sum of
// red, green and blue within 3 pixels of each point.
export const readPng = (page, png, points) =>
  page.evaluate(
    async ({ text, points }) => {
      const bytes = Uint8Array.from(atob(text), (c) => c.charCodeAt(0))
      const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }))
      const canvas = document.createElement("canvas")
      canvas.width = bitmap.width
      canvas.height = bitmap.height
      const context = canvas.getContext("2d", { willReadFrequently: true })
      context.drawImage(bitmap, 0, 0)
      const data = context.getImageData(0, 0, canvas.width, canvas.height).data
      const at = (x, y) => [data[(y * canvas.width + x) * 4], data[(y * canvas.width + x) * 4 + 1], data[(y * canvas.width + x) * 4 + 2], data[(y * canvas.width + x) * 4 + 3]]
      const darkest = ([x, y]) => {
        let best = 765
        for (let dy = -3; dy <= 3; dy++)
          for (let dx = -3; dx <= 3; dx++) {
            const px = x + dx
            const py = y + dy
            if (px < 0 || py < 0 || px >= canvas.width || py >= canvas.height) continue
            const [r, g, b] = at(px, py)
            best = Math.min(best, r + g + b)
          }
        return best
      }
      return { width: canvas.width, height: canvas.height, pixels: points.map(([x, y]) => at(x, y)), darkest: points.map(darkest) }
    },
    { text: png.toString("base64"), points },
  )

// The pixels that differ between two PNG files of the same size. `bands` are pairs of rows (first, last).
// It returns how many pixels differ inside the bands and how many differ anywhere else.
export const diffPng = (page, original, copy, bands) =>
  page.evaluate(
    async ({ first, second, bands }) => {
      const decode = async (text) => {
        const bytes = Uint8Array.from(atob(text), (c) => c.charCodeAt(0))
        const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }))
        const canvas = document.createElement("canvas")
        canvas.width = bitmap.width
        canvas.height = bitmap.height
        const context = canvas.getContext("2d", { willReadFrequently: true })
        context.drawImage(bitmap, 0, 0)
        return { width: bitmap.width, height: bitmap.height, pixels: new Uint32Array(context.getImageData(0, 0, bitmap.width, bitmap.height).data.buffer) }
      }
      const one = await decode(first)
      const two = await decode(second)
      if (one.width !== two.width || one.height !== two.height) return { same: false, original: [one.width, one.height], copy: [two.width, two.height], inside: 0, outside: 0 }
      let inside = 0
      let outside = 0
      for (let y = 0; y < one.height; y++) {
        const banded = bands.some(([top, bottom]) => y >= top && y <= bottom)
        for (let x = 0; x < one.width; x++) {
          if (one.pixels[y * one.width + x] === two.pixels[y * one.width + x]) continue
          if (banded) inside += 1
          else outside += 1
        }
      }
      return { same: true, original: [one.width, one.height], copy: [two.width, two.height], inside, outside }
    },
    { first: original.toString("base64"), second: copy.toString("base64"), bands },
  )
