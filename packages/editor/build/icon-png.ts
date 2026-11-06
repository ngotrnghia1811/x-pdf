import { deflateSync } from "node:zlib"

// The Home Screen icon as a PNG. iPadOS needs a PNG for
// apple-touch-icon. WHY made here: a plain icon needs no image tool and no
// binary file in git.
//
// The icon: a white page with a blue ink line, on a dark blue square.

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})

function crc32(bytes: Buffer): number {
  let c = 0xffffffff
  for (const b of bytes) c = (CRC_TABLE[(c ^ b) & 0xff] as number) ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, "ascii"), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([length, body, crc])
}

export function iconPng(size: number): Buffer {
  const rows: Buffer[] = []
  const pageLeft = size * 0.25
  const pageRight = size * 0.75
  const pageTop = size * 0.17
  const pageBottom = size * 0.83
  const lineWidth = size * 0.035
  for (let y = 0; y < size; y++) {
    const row = Buffer.alloc(1 + size * 3)
    for (let x = 0; x < size; x++) {
      let rgb = [0x1f, 0x3a, 0x6e]
      if (x >= pageLeft && x < pageRight && y >= pageTop && y < pageBottom) {
        rgb = [0xff, 0xff, 0xff]
        // A wave of ink across the page.
        const u = (x - pageLeft) / (pageRight - pageLeft)
        const waveY = size * 0.5 + Math.sin(u * Math.PI * 2) * size * 0.08
        if (u > 0.12 && u < 0.88 && Math.abs(y - waveY) < lineWidth) rgb = [0x1f, 0x4f, 0xbf]
      }
      row[1 + x * 3] = rgb[0] as number
      row[2 + x * 3] = rgb[1] as number
      row[3 + x * 3] = rgb[2] as number
    }
    rows.push(row)
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(size, 0)
  header.writeUInt32BE(size, 4)
  header[8] = 8 // bit depth
  header[9] = 2 // RGB
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", header), chunk("IDAT", deflateSync(Buffer.concat(rows))), chunk("IEND", Buffer.alloc(0))])
}
