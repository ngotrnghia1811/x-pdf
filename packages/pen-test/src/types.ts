// The records that the page keeps and the log file that it sends.
// The page writes them. The analysis and the report read them.

// What the user holds in the hand. The user sets it in the top bar. WHY: a
// capacitive stylus looks like a finger to Safari. With the label, the report
// can compare the contact size of the stylus with the size of a finger.
export type Label = "stylus" | "finger" | "palm"

export const LABELS: readonly Label[] = ["stylus", "finger", "palm"]

// One Pointer Event. Only the events of a contact are kept (down, move with
// the contact down, up, cancel).
export interface PointerRec {
  ev: "down" | "move" | "up" | "cancel"
  id: number // pointerId
  pt: string // pointerType: "pen", "touch", "mouse"
  prim: boolean // isPrimary
  btn: number // buttons
  x: number // clientX
  y: number // clientY
  pr: number // pressure
  tpr: number // tangentialPressure
  tx: number // tiltX
  ty: number // tiltY
  alt: number // altitudeAngle
  az: number // azimuthAngle
  tw: number // twist
  w: number // width of the contact
  h: number // height of the contact
  t: number // event.timeStamp
  now: number // performance.now() in the handler
  co: number // number of coalesced events (0 when the API is missing)
  pe: number // number of predicted events (0 when the API is missing)
  dup: number // coalesced samples with the same x, y and timeStamp as another one (WebKit bug 316105)
  lab: Label
}

// One changed touch of a Touch Event.
export interface TouchRec {
  ev: "start" | "move" | "end" | "cancel"
  id: number // identifier
  tt: string // touchType: "stylus", "direct", or "unknown" when Safari gives none
  x: number
  y: number
  force: number
  rx: number // radiusX
  ry: number // radiusY
  rot: number // rotationAngle
  alt: number // altitudeAngle
  az: number // azimuthAngle
  n: number // number of touches on the screen after this event
  t: number // event.timeStamp
  now: number // performance.now() in the handler
  lab: Label
}

export interface DeviceFacts {
  userAgent: string
  platform: string
  maxTouchPoints: number
  screen: { w: number; h: number }
  inner: { w: number; h: number }
  dpr: number
  navigatorStandalone: boolean | null // iOS only
  displayModeStandalone: boolean
  hasCoalesced: boolean
  hasPredicted: boolean
  hasTouchEvent: boolean
  frameRate: number | null // frames per second, measured over 2 seconds
}

export interface RawEvents<T> {
  total: number
  head: T[] // the first events
  tail: T[] // the last events (after the head)
}

export interface Settings {
  deviceLabel: string
  path: "pointer" | "touch" // which path draws
  drawWith: "auto" | "pen" | "both"
  pressure: "auto" | "use" | "simulate"
  label: Label
}

// The file that the page sends. `analysis` is the running state of
// `analysis.ts`. The report reads it. `raw` is for a closer look.
export interface PenTestLog {
  version: 1
  sessionId: string
  deviceLabel: string
  startedAt: string // ISO 8601
  sentAt: string // ISO 8601
  durationMs: number
  strokes: number
  settings: Settings
  device: DeviceFacts
  pdf: { ok: boolean; error: string | null }
  analysis: import("./analysis").AnalysisState
  raw: { pointer: RawEvents<PointerRec>; touch: RawEvents<TouchRec> }
}
