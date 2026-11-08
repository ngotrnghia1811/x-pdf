import { shrinkPicture } from "../ink/picture-item"

export const PICTURE_ACCEPT = "image/png,image/jpeg,image/webp,image/gif"
export const PICTURE_UNREADABLE = "This picture could not be read."

export function isPictureFile(file: File): boolean {
  return PICTURE_ACCEPT.split(",").includes(file.type) || /\.(png|jpe?g|webp|gif)$/i.test(file.name)
}

// WHY an img fallback: Safari versions without createImageBitmap still decode pictures.
export async function decodePicture(blob: Blob): Promise<{ source: CanvasImageSource; width: number; height: number; close(): void }> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(blob)
      return { source: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close() }
    } catch { /* WHY fallback: the img decoder can support another image kind. */ }
  }
  const url = URL.createObjectURL(blob)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    return { source: image, width: image.naturalWidth, height: image.naturalHeight, close: () => { image.src = "" } }
  } finally {
    URL.revokeObjectURL(url)
  }
}

export async function preparePicture(file: File): Promise<{ bytes: Uint8Array; width: number; height: number }> {
  if (!isPictureFile(file)) throw new Error(PICTURE_UNREADABLE)
  const decoded = await decodePicture(file)
  const canvas = document.createElement("canvas")
  try {
    const size = shrinkPicture(decoded)
    canvas.width = size.width
    canvas.height = size.height
    const ctx = canvas.getContext("2d", { willReadFrequently: true })
    if (!ctx || !decoded.width || !decoded.height) throw new Error(PICTURE_UNREADABLE)
    ctx.drawImage(decoded.source, 0, 0, size.width, size.height)
    const pixels = ctx.getImageData(0, 0, size.width, size.height).data
    let transparent = false
    for (let i = 3; i < pixels.length; i += 4) if (pixels[i] !== 255) { transparent = true; break }
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, transparent ? "image/png" : "image/jpeg", 0.9))
    if (!blob) throw new Error(PICTURE_UNREADABLE)
    return { bytes: new Uint8Array(await blob.arrayBuffer()), ...size }
  } finally {
    decoded.close()
    canvas.width = 0
    canvas.height = 0
  }
}
