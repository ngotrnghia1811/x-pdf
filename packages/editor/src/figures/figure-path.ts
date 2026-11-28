// The rules for the PNG figures of the figure folder (unit 4.14). Pure code.
// The Mac agent (desktop) and the editor share it.
//
// A figure path is "<folder name>/<subfolders>/<file>.png", for example
// "blog-figures/oloop-01-hero-panel.png". WHY the folder name first: two
// folders can hold a "hero.png", and the path stays the same when the user
// picks the same folder again.

// "<name> (ink).png" is the copy that x-pdf writes for x-editor.
export const FIGURE_COPY_SUFFIX = " (ink).png"

const COPY = /\s\(ink\)\.png$/i
const PNG = /\.png$/i

// WHY 25 million pixels: an iPad mini decodes the picture in the PDF page, and
// a bigger picture can make Safari restart the page. The blog figures are
// about 4 million pixels.
export const FIGURE_MAX_PIXELS = 25_000_000

export function isFigureCopy(name: string): boolean {
  return COPY.test(name)
}

// True for a PNG that counts as a figure: not hidden, not a copy.
export function isFigurePng(name: string): boolean {
  return PNG.test(name) && !name.startsWith(".") && !isFigureCopy(name)
}

// "a/b.png" gives "a/b (ink).png". Null when the path is not a figure path.
export function figureCopyPath(figurePath: string): string | null {
  if (!isFigurePng(figurePath.slice(figurePath.lastIndexOf("/") + 1))) return null
  return `${figurePath.slice(0, -4)}${FIGURE_COPY_SUFFIX}`
}

// The name of the figure in the list: the file name without ".png".
export function figureTitle(figurePath: string): string {
  return figurePath.slice(figurePath.lastIndexOf("/") + 1).replace(PNG, "")
}

// The name of the figure folder: the last part of its full path, in NFC like the scan.
// "/Users/me/blog-figures/" gives "blog-figures". It is "" for an empty path.
export function folderName(root: string): string {
  return (root.split("/").filter((part) => part !== "").pop() ?? "").normalize("NFC")
}

// True when the figure lies in the folder that the setting names. WHY: only then does the Mac own its
// copy. A figure of an older folder stays in the list, but this Mac writes no copy for it.
export function inFigureFolder(figurePath: string, root: string): boolean {
  const name = folderName(root)
  return name !== "" && figurePath.normalize("NFC").startsWith(`${name}/`)
}

// The folder names above the file, root first: "a/b/c.png" gives ["a", "b"].
export function figureFolders(figurePath: string): string[] {
  return figurePath.split("/").slice(0, -1)
}

// True when no segment is empty, "." or "..". WHY: a path from the page must
// never leave the figure folder.
export function isSafeFigurePath(figurePath: string): boolean {
  const parts = figurePath.split("/")
  return parts.length >= 2 && !parts.some((part) => part === "" || part === "." || part === "..")
}

export interface PngSize {
  width: number
  height: number
}

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

// The pixel size from the first 24 bytes of a PNG, or null when the bytes are
// not a PNG. WHY the header only: the check must not decode a big picture.
export function pngSize(head: Uint8Array): PngSize | null {
  if (head.length < 24 || !SIGNATURE.every((byte, index) => head[index] === byte)) return null
  if (String.fromCharCode(head[12]!, head[13]!, head[14]!, head[15]!) !== "IHDR") return null
  const view = new DataView(head.buffer, head.byteOffset, head.byteLength)
  const width = view.getUint32(16)
  const height = view.getUint32(20)
  return width > 0 && height > 0 ? { width, height } : null
}

// A plain sentence when the picture cannot be a figure, else null.
export function figureSizeProblem(size: PngSize | null): string | null {
  if (size === null) return "is not a PNG picture"
  if (size.width * size.height > FIGURE_MAX_PIXELS) return `has ${size.width} x ${size.height} pixels, more than the limit of ${FIGURE_MAX_PIXELS / 1_000_000} million`
  return null
}
