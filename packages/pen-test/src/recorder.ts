import { addInputToFrame, addPointer, addTouch, createState, tick, type Path } from "./analysis"
import { RawKeeper } from "./raw-keeper"
import type { Label, PointerRec, TouchRec } from "./types"

// What the page learns from the coalesced and the predicted events of one move.
export interface MoveExtras {
  co: number
  pe: number
  dup: number
}

// The Touch Event API of WebKit has fields that the TypeScript types do not know.
interface WebKitTouch {
  touchType?: string
  altitudeAngle?: number
  azimuthAngle?: number
}

interface WebKitPointer {
  altitudeAngle?: number
  azimuthAngle?: number
}

// Takes every event of both paths (Pointer Events and Touch Events), turns it
// into a record, and feeds the analysis. Both paths are always recorded. The
// setting "Input path" decides only which path draws.
export class Recorder {
  readonly state = createState()
  readonly rawPointer = new RawKeeper<PointerRec>()
  readonly rawTouch = new RawKeeper<TouchRec>()
  // What the user holds in the hand. The user sets it in the top bar.
  label: Label = "stylus"
  // True after any pen event (pointerType "pen" or touchType "stylus").
  penSeen = false
  // The number of records. The sender uses it to find out if there is new data.
  eventCount = 0

  private readonly waiting: Record<Path, number[]> = { pointer: [], touch: [] }

  pointer(e: PointerEvent, ev: PointerRec["ev"], extras: MoveExtras = { co: 0, pe: 0, dup: 0 }): PointerRec {
    const webkit = e as unknown as WebKitPointer
    const rec: PointerRec = {
      ev,
      id: e.pointerId,
      pt: e.pointerType,
      prim: e.isPrimary,
      btn: e.buttons,
      x: round(e.clientX),
      y: round(e.clientY),
      pr: round(e.pressure, 3),
      tpr: round(e.tangentialPressure, 3),
      tx: e.tiltX,
      ty: e.tiltY,
      alt: round(webkit.altitudeAngle ?? 0, 3),
      az: round(webkit.azimuthAngle ?? 0, 3),
      tw: e.twist,
      w: round(e.width),
      h: round(e.height),
      t: round(e.timeStamp),
      now: round(performance.now()),
      co: extras.co,
      pe: extras.pe,
      dup: extras.dup,
      lab: this.label,
    }
    if (e.pointerType === "pen") this.penSeen = true
    addPointer(this.state, rec)
    this.rawPointer.push(rec)
    this.eventCount += 1
    if (ev === "move") this.waiting.pointer.push(e.timeStamp)
    return rec
  }

  touch(touch: Touch, ev: TouchRec["ev"], touchesOnScreen: number, timeStamp: number): TouchRec {
    const webkit = touch as unknown as WebKitTouch
    const rec: TouchRec = {
      ev,
      id: touch.identifier,
      tt: webkit.touchType ?? "unknown",
      x: round(touch.clientX),
      y: round(touch.clientY),
      force: round(touch.force, 3),
      rx: round(touch.radiusX),
      ry: round(touch.radiusY),
      rot: round(touch.rotationAngle),
      alt: round(webkit.altitudeAngle ?? 0, 3),
      az: round(webkit.azimuthAngle ?? 0, 3),
      n: touchesOnScreen,
      t: round(timeStamp),
      now: round(performance.now()),
      lab: this.label,
    }
    if (rec.tt === "stylus") this.penSeen = true
    addTouch(this.state, rec)
    this.rawTouch.push(rec)
    this.eventCount += 1
    if (ev === "move") this.waiting.touch.push(timeStamp)
    return rec
  }

  // Runs in the first animation frame after the move events. It measures the
  // input-to-frame time: from event.timeStamp to this callback.
  onFrame(): void {
    const now = performance.now()
    for (const path of ["pointer", "touch"] as const) {
      for (const stamp of this.waiting[path]) addInputToFrame(this.state, path, now - stamp)
      this.waiting[path].length = 0
    }
  }

  // Runs on a short timer, so that gaps and lost pen-downs show up in time.
  tick(): void {
    tick(this.state, performance.now())
  }
}

function round(value: number, digits = 1): number {
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}
