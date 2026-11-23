// The rules of the visual issue tool that need no page (unit 4.11, Q-A 2:10.3 and 2:10.4).
// The words and the sizes are the ones of the oc2 skill "visual-issue-tool".

export const COMMENT_LIMIT = 5000
export const NOTE_LIMIT = 2000
export const PICTURE_LIMIT = 4 * 1024 * 1024
// WHY these sizes: the picture shrinks to 3/4, 1/2 and 1/3 until it fits the limit.
export const PICTURE_SCALES: readonly number[] = [1, 3 / 4, 1 / 2, 1 / 3]
// An area under 16 x 16 CSS pixels takes no picture.
export const MIN_SELECTION = 16
// The round button: 40 x 40 CSS pixels, 16 from the bottom and right edges.
export const BUTTON_SIZE = 40
export const BUTTON_MARGIN = 16
// Every element of the tool carries this attribute, so the picture leaves it out.
export const EXCLUDE_ATTRIBUTE = "data-x-pdf-visual-issue-exclude"

export const BUTTON_LABEL = "Report a visual issue"
export const TOAST_SENT = "Issue sent. Thank you."
export const TOAST_SAVED = "Issue saved. It goes to the hub when you are home."

export interface Point {
  x: number
  y: number
}

export interface Area {
  x: number
  y: number
  width: number
  height: number
}

export function areaOf(start: Point, end: Point): Area {
  return { x: Math.min(start.x, end.x), y: Math.min(start.y, end.y), width: Math.abs(end.x - start.x), height: Math.abs(end.y - start.y) }
}

export function clampPoint(point: Point, width: number, height: number): Point {
  return { x: Math.min(Math.max(point.x, 0), width), y: Math.min(Math.max(point.y, 0), height) }
}

export function isTooSmall(area: Area): boolean {
  return area.width < MIN_SELECTION || area.height < MIN_SELECTION
}

// The part of an area that the button covers, as a test for the controls that must move away.
export function buttonRect(windowWidth: number, windowHeight: number): Area {
  return { x: windowWidth - BUTTON_MARGIN - BUTTON_SIZE, y: windowHeight - BUTTON_MARGIN - BUTTON_SIZE, width: BUTTON_SIZE, height: BUTTON_SIZE }
}

export function overlaps(a: Area, b: Area): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
}

// The id of a report: the UTC time and 6 hex characters, like the hub makes them.
// WHY the device makes it: a report that waits offline keeps its id, so the hub
// can tell a second send of the same report (Q-A 2:10.4 line 3).
export function reportId(time: Date, random: () => number = Math.random): string {
  const stamp = time.toISOString().slice(0, 19).replace(/[-:]/g, "")
  let hex = ""
  for (let i = 0; i < 6; i += 1) hex += Math.floor(random() * 16).toString(16)
  return `${stamp}Z-${hex}`
}

// The bytes of a PNG data address.
export function dataUrlBytes(dataUrl: string): number {
  const base64 = dataUrl.slice(dataUrl.indexOf(",") + 1)
  return Math.floor((base64.length * 3) / 4) - (base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0)
}

// The first scale whose picture fits the limit. `make` draws the picture at a scale.
// Returns null when even the last scale is too large.
export function firstFit(make: (scale: number) => string, limit: number = PICTURE_LIMIT, scales: readonly number[] = PICTURE_SCALES): { dataUrl: string; scale: number } | null {
  for (const scale of scales) {
    const dataUrl = make(scale)
    if (dataUrlBytes(dataUrl) <= limit) return { dataUrl, scale }
  }
  return null
}

// The canvas pixels for one CSS pixel. WHY a cap: a full-window canvas of an
// M1 iPad at 2x is about 7.5 million pixels. The cap keeps the picture of a
// large window inside the memory of an iPad mini 5.
export const MAX_CAPTURE_PIXELS = 12_000_000
export function captureRatio(width: number, height: number, devicePixelRatio: number): number {
  const wanted = Math.min(Math.max(1, devicePixelRatio), 2)
  const cap = Math.sqrt(MAX_CAPTURE_PIXELS / Math.max(1, width * height))
  return Math.max(1, Math.min(wanted, cap))
}

// The text of a time for the list of reports, for example "23 Nov 2026, 10:05".
export function timeText(iso: string): string {
  const time = new Date(iso)
  if (Number.isNaN(time.getTime())) return iso
  return time.toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })
}

// The screen of a report from the page address.
export function screenOf(hash: string): string {
  if (hash.startsWith("#/file/")) return "PDF view"
  if (hash.startsWith("#/diagram/")) return "Diagram view"
  return "File list"
}
