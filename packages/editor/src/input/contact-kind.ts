// Tells the stylus apart from a finger (Q-A 6.2 bug). Pure code.
//
// WHY three signs: Safari on the iPads normally reports the stylus as
// pointerType "pen". The user saw the pen drag the page "right after I change
// color", so Safari can then report the stylus as pointerType "touch" (an
// inference that fits WebKit bug 272812, R31). The pen test (R32) gives two
// more signs that do not depend on pointerType:
// - The Touch of the stylus has touchType "stylus".
// - The contact of the stylus is 0.5 x 0.5 px. A finger is about 51 px
//   (iPad mini 5) to 63 px (M1 iPad).
// A contact is the stylus when any sign holds. A finger never draws.

export type ContactKind = "stylus" | "mouse" | "finger"

export interface PointerContact {
  pointerType: string
  width: number
  height: number
  x: number // clientX
  y: number // clientY
  time: number // event.timeStamp
}

// One Touch of a touchstart event.
export interface TouchContact {
  stylus: boolean // touchType === "stylus"
  x: number
  y: number
  time: number
}

// The largest contact size of the stylus, in CSS pixels.
export const STYLUS_MAX_SIZE_PX = 1
// A Touch and a pointer event of the same contact come from one platform
// event, so they have about the same time and position.
export const MATCH_MAX_MS = 30
export const MATCH_MAX_PX = 4
// How long a Touch stays in the list for a match.
const KEEP_MS = 500

export function kindFromPointer(contact: PointerContact): ContactKind {
  if (contact.pointerType === "pen") return "stylus"
  if (contact.pointerType === "mouse") return "mouse"
  if (contact.width <= STYLUS_MAX_SIZE_PX && contact.height <= STYLUS_MAX_SIZE_PX) return "stylus"
  return "finger"
}

export function sameContact(pointer: PointerContact, touch: TouchContact): boolean {
  return Math.abs(pointer.time - touch.time) <= MATCH_MAX_MS && Math.hypot(pointer.x - touch.x, pointer.y - touch.y) <= MATCH_MAX_PX
}

// Keeps the recent Touches. WHY both orders: the pointerdown of a contact can
// come before or after its touchstart. A pointer that comes first asks again
// when the Touch comes (stylusTouchFor).
export class TouchLog {
  private touches: TouchContact[] = []

  add(touch: TouchContact): void {
    this.touches = this.touches.filter((t) => touch.time - t.time <= KEEP_MS)
    this.touches.push(touch)
  }

  // True when a recent Touch of the stylus matches the pointer.
  stylusTouchFor(pointer: PointerContact): boolean {
    return this.touches.some((t) => t.stylus && sameContact(pointer, t))
  }

  // The kind of a new pointer contact, with the Touches seen so far.
  classify(pointer: PointerContact): ContactKind {
    const kind = kindFromPointer(pointer)
    if (kind === "finger" && this.stylusTouchFor(pointer)) return "stylus"
    return kind
  }
}
