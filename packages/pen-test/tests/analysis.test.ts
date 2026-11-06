import { describe, expect, it } from "vitest"
import { addInputToFrame, addPointer, addTouch, createState, settle, summarize, tick, type AnalysisState } from "../src/analysis"
import type { PointerRec, TouchRec } from "../src/types"
import { pointer, touch } from "./helpers"

function feed(events: Array<{ kind: "p"; rec: PointerRec } | { kind: "t"; rec: TouchRec }>): AnalysisState {
  const state = createState()
  for (const e of events) {
    if (e.kind === "p") addPointer(state, e.rec)
    else addTouch(state, e.rec)
  }
  return state
}
const p = (rec: PointerRec) => ({ kind: "p" as const, rec })
const t = (rec: TouchRec) => ({ kind: "t" as const, rec })

describe("stylus type guess", () => {
  it("guesses pen from pointerType pen, and reports pressure and tilt", () => {
    const s = feed([
      p(pointer({ ev: "down", now: 0, pr: 0.1, tx: 5, ty: -3 })),
      p(pointer({ ev: "move", now: 16, pr: 0.4, tx: 10, ty: -6 })),
      p(pointer({ ev: "move", now: 32, pr: 0.9, tx: 12, ty: -8 })),
      p(pointer({ ev: "up", now: 40, pr: 0 })),
    ])
    const sum = summarize(s)
    expect(sum.stylus.guess).toBe("pen")
    const pen = sum.pointerTypes["pen"]
    expect(pen?.pressure).toEqual({ min: 0.1, max: 0.9, distinct: 3, varies: true })
    expect(pen?.tilt.seen).toBe(true)
    expect(pen?.tilt.x).toEqual({ min: 5, max: 12 })
    expect(pen?.tilt.y).toEqual({ min: -8, max: -3 })
  })

  it("says that the pressure does not vary for a constant value", () => {
    const s = feed([
      p(pointer({ ev: "down", now: 0, pr: 0.5 })),
      p(pointer({ ev: "move", now: 16, pr: 0.5 })),
      p(pointer({ ev: "move", now: 32, pr: 0.5 })),
    ])
    const pen = summarize(s).pointerTypes["pen"]
    expect(pen?.pressure?.varies).toBe(false)
    expect(pen?.tilt.seen).toBe(false)
  })

  it("guesses touch when only pointerType touch and touchType direct arrive", () => {
    const s = feed([
      p(pointer({ ev: "down", now: 0, pt: "touch" })),
      p(pointer({ ev: "move", now: 16, pt: "touch" })),
      t(touch({ ev: "start", now: 1 })),
    ])
    expect(summarize(s).stylus.guess).toBe("touch")
  })

  it("guesses pen in Touch Events only when no pen pointer arrives", () => {
    const s = feed([t(touch({ ev: "start", now: 0, tt: "stylus" })), p(pointer({ ev: "down", now: 1, pt: "touch" }))])
    expect(summarize(s).stylus.guess).toBe("pen-in-touch-events-only")
  })

  it("guesses none with no event", () => {
    expect(summarize(createState()).stylus.guess).toBe("none")
  })
})

describe("lost pen-down (WebKit bug 269535)", () => {
  it("does not count a stylus touchstart with a pen pointerdown within 50 ms", () => {
    const s = feed([
      p(pointer({ ev: "down", now: 1000 })),
      t(touch({ ev: "start", now: 1020, tt: "stylus" })),
      t(touch({ ev: "start", now: 3000, tt: "stylus" })),
      p(pointer({ ev: "down", now: 3050 })), // exactly 50 ms: still a match
    ])
    settle(s)
    const sum = summarize(s)
    expect(sum.lostPenDowns).toBe(0)
    expect(sum.penDownsPointerOnly).toBe(0)
  })

  it("counts a stylus touchstart with no pen pointerdown in 50 ms", () => {
    const s = feed([t(touch({ ev: "start", now: 1000, tt: "stylus" })), p(pointer({ ev: "down", now: 1051 })), p(pointer({ ev: "up", now: 1100 }))])
    settle(s)
    const sum = summarize(s)
    expect(sum.lostPenDowns).toBe(1)
    expect(sum.penDownsPointerOnly).toBe(1)
  })

  it("counts a lost pen-down when the time passes without a later event", () => {
    const s = createState()
    addTouch(s, touch({ ev: "start", now: 500, tt: "stylus" }))
    tick(s, 549)
    expect(summarize(s).lostPenDowns).toBe(0)
    tick(s, 551)
    expect(summarize(s).lostPenDowns).toBe(1)
  })

  it("counts a pen pointerdown with no stylus touchstart", () => {
    const s = feed([p(pointer({ ev: "down", now: 10 })), p(pointer({ ev: "up", now: 20 }))])
    settle(s)
    expect(summarize(s).penDownsPointerOnly).toBe(1)
    expect(summarize(s).lostPenDowns).toBe(0)
  })

  it("ignores finger touches", () => {
    const s = feed([t(touch({ ev: "start", now: 10, tt: "direct" })), p(pointer({ ev: "down", now: 10, pt: "touch" }))])
    settle(s)
    expect(summarize(s).lostPenDowns).toBe(0)
    expect(summarize(s).penDownsPointerOnly).toBe(0)
  })
})

describe("gaps over 100 ms (WebKit bug 301405)", () => {
  it("counts a move that comes after a pause of more than 100 ms, with its length", () => {
    const s = feed([
      p(pointer({ ev: "down", now: 0 })),
      p(pointer({ ev: "move", now: 16 })),
      p(pointer({ ev: "move", now: 32 })),
      p(pointer({ ev: "move", now: 232 })), // 200 ms pause
      p(pointer({ ev: "move", now: 248 })),
      p(pointer({ ev: "up", now: 260 })),
    ])
    const sum = summarize(s)
    expect(sum.gaps.total).toBe(1)
    expect(sum.gaps.maxMs).toBe(200)
    expect(sum.gaps.byKey["pointer:pen"]?.count).toBe(1)
    expect(sum.gaps.otherPathActive).toBe(0)
  })

  it("does not count a pause of exactly 100 ms", () => {
    const s = feed([p(pointer({ ev: "down", now: 0 })), p(pointer({ ev: "move", now: 100 })), p(pointer({ ev: "up", now: 200 }))])
    expect(summarize(s).gaps.total).toBe(0)
  })

  it("counts one gap once when a tick sees it first, and keeps the exact length", () => {
    const s = createState()
    addPointer(s, pointer({ ev: "down", now: 0 }))
    addPointer(s, pointer({ ev: "move", now: 10 }))
    tick(s, 120)
    tick(s, 170)
    expect(summarize(s).gaps.total).toBe(1)
    addPointer(s, pointer({ ev: "move", now: 310 }))
    const sum = summarize(s)
    expect(sum.gaps.total).toBe(1)
    expect(sum.gaps.maxMs).toBe(300)
  })

  it("does not count a contact that is up", () => {
    const s = createState()
    addPointer(s, pointer({ ev: "down", now: 0 }))
    addPointer(s, pointer({ ev: "up", now: 20 }))
    tick(s, 5000)
    expect(summarize(s).gaps.total).toBe(0)
  })

  it("marks a gap where the other path kept sending moves", () => {
    const s = createState()
    addPointer(s, pointer({ ev: "down", now: 0 }))
    addTouch(s, touch({ ev: "start", now: 1, tt: "stylus" }))
    addPointer(s, pointer({ ev: "move", now: 10 }))
    addTouch(s, touch({ ev: "move", now: 20, tt: "stylus" }))
    addTouch(s, touch({ ev: "move", now: 60, tt: "stylus" }))
    addTouch(s, touch({ ev: "move", now: 100, tt: "stylus" }))
    addTouch(s, touch({ ev: "move", now: 140, tt: "stylus" }))
    // The pointer path has been silent for 130 ms; the touch path moved at 140.
    addPointer(s, pointer({ ev: "move", now: 150 }))
    const sum = summarize(s)
    expect(sum.gaps.byKey["pointer:pen"]?.count).toBe(1)
    expect(sum.gaps.byKey["pointer:pen"]?.otherPathActive).toBe(1)
    expect(sum.gaps.otherPathActive).toBe(1)
  })
})

describe("taps", () => {
  function tapFingers(s: AnalysisState, start: number, fingers: number, length = 80, tt = "direct"): void {
    for (let i = 0; i < fingers; i++) addTouch(s, touch({ ev: "start", now: start + i * 5, id: 10 + i, tt, x: 100 + i * 50, n: i + 1 }))
    for (let i = 0; i < fingers; i++) addTouch(s, touch({ ev: "end", now: start + length + i * 5, id: 10 + i, tt, x: 100 + i * 50, n: fingers - i - 1 }))
  }

  it("counts 2-finger and 3-finger taps", () => {
    const s = createState()
    tapFingers(s, 1000, 2)
    tapFingers(s, 3000, 3)
    tapFingers(s, 5000, 3)
    settle(s)
    const sum = summarize(s)
    expect(sum.taps.byKey["direct:2"]?.taps).toBe(1)
    expect(sum.taps.byKey["direct:3"]?.taps).toBe(2)
    expect(sum.taps.byKey["direct:1"]).toBeUndefined()
  })

  it("counts a 1-finger double tap and a triple tap", () => {
    const s = createState()
    tapFingers(s, 1000, 1)
    tapFingers(s, 1200, 1) // 2 taps: a double
    tapFingers(s, 4000, 1)
    tapFingers(s, 4200, 1)
    tapFingers(s, 4400, 1) // 3 taps: a triple
    settle(s)
    const one = summarize(s).taps.byKey["direct:1"]
    expect(one).toEqual({ taps: 5, doubles: 1, triples: 1 })
  })

  it("closes a double tap with the time, without a later tap", () => {
    const s = createState()
    tapFingers(s, 1000, 2)
    tapFingers(s, 1200, 2)
    tick(s, 1200 + 80 + 400)
    expect(summarize(s).taps.byKey["direct:2"]).toEqual({ taps: 2, doubles: 1, triples: 0 })
  })

  it("does not count a long press or a swipe as a tap", () => {
    const s = createState()
    tapFingers(s, 1000, 1, 400) // too long
    addTouch(s, touch({ ev: "start", now: 3000, id: 5 }))
    addTouch(s, touch({ ev: "move", now: 3030, id: 5, x: 160 })) // moved 60 px
    addTouch(s, touch({ ev: "end", now: 3080, id: 5, x: 160 }))
    settle(s)
    expect(summarize(s).taps.byKey).toEqual({})
  })

  it("counts a group that the system cancelled", () => {
    const s = createState()
    for (let i = 0; i < 3; i++) addTouch(s, touch({ ev: "start", now: 100 + i, id: i, x: 100 + i * 50 }))
    for (let i = 0; i < 3; i++) addTouch(s, touch({ ev: "cancel", now: 150, id: i, x: 100 + i * 50 }))
    const sum = summarize(s)
    expect(sum.taps.byKey).toEqual({})
    expect(sum.taps.cancelledGroups).toEqual({ "3": 1 })
    expect(sum.cancels.touch).toBe(3)
  })

  it("does not mix taps of different finger counts into one double tap", () => {
    const s = createState()
    tapFingers(s, 1000, 1)
    tapFingers(s, 1200, 2)
    settle(s)
    const sum = summarize(s)
    expect(sum.taps.byKey["direct:1"]).toEqual({ taps: 1, doubles: 0, triples: 0 })
    expect(sum.taps.byKey["direct:2"]).toEqual({ taps: 1, doubles: 0, triples: 0 })
  })
})

describe("event rate and coalesced samples", () => {
  it("counts moves per second and coalesced samples per second, for full seconds only", () => {
    const events: Array<ReturnType<typeof p>> = [p(pointer({ ev: "down", now: 5000 }))]
    // Second 5: 60 moves with 2 coalesced samples each. Second 6: 30 moves with 3 each.
    for (let i = 0; i < 60; i++) events.push(p(pointer({ ev: "move", now: 5000 + i * 16, co: 2 })))
    for (let i = 0; i < 30; i++) events.push(p(pointer({ ev: "move", now: 6000 + i * 16, co: 3 })))
    // Second 7: only 3 moves. Too few to count.
    for (let i = 0; i < 3; i++) events.push(p(pointer({ ev: "move", now: 7000 + i * 16, co: 1 })))
    const sum = summarize(feed(events))
    const rate = sum.rates["pen"]
    expect(rate?.seconds).toBe(2)
    expect(rate?.movesMedian).toBe(45)
    expect(rate?.movesP95).toBeCloseTo(58.5)
    expect(rate?.coalescedMedian).toBe((120 + 90) / 2)
    expect(sum.coalesced.moves).toBe(93)
    expect(sum.coalesced.samples).toBe(60 * 2 + 30 * 3 + 3)
  })

  it("counts duplicate coalesced samples and their share", () => {
    const s = feed([
      p(pointer({ ev: "down", now: 0 })),
      p(pointer({ ev: "move", now: 16, co: 4, dup: 1 })),
      p(pointer({ ev: "move", now: 32, co: 6, dup: 3 })),
    ])
    const c = summarize(s).coalesced
    expect(c.duplicates).toBe(4)
    expect(c.samples).toBe(10)
    expect(c.duplicatePercent).toBe(40)
    expect(c.apiSeen).toBe(true)
  })

  it("says the API is not seen when every move has 0 coalesced events", () => {
    const s = feed([p(pointer({ ev: "down", now: 0 })), p(pointer({ ev: "move", now: 16, co: 0 }))])
    const c = summarize(s).coalesced
    expect(c.apiSeen).toBe(false)
    expect(c.duplicatePercent).toBeNull()
  })
})

describe("timing", () => {
  it("summarizes input-to-frame time and event-to-handler time", () => {
    const s = createState()
    addPointer(s, pointer({ ev: "down", now: 0 }))
    addPointer(s, pointer({ ev: "move", now: 100, t: 98 }))
    addPointer(s, pointer({ ev: "move", now: 116, t: 112 }))
    for (const ms of [4, 8, 12, 16, 20]) addInputToFrame(s, "pointer", ms)
    const timing = summarize(s).timing
    expect(timing.pointer.inputToFrame).toEqual({ n: 5, min: 4, median: 12, p95: 19.2, max: 20 })
    expect(timing.pointer.handlerLag?.median).toBe(3)
    expect(timing.pointer.handlerLag?.max).toBe(4)
    expect(timing.touch.inputToFrame).toBeNull()
  })
})

describe("contact size", () => {
  it("groups the size by what the user held", () => {
    const s = feed([
      p(pointer({ ev: "down", now: 0, lab: "stylus", w: 4, h: 4 })),
      p(pointer({ ev: "move", now: 16, lab: "stylus", w: 6, h: 6 })),
      p(pointer({ ev: "down", now: 1000, id: 2, pt: "touch", lab: "palm", w: 80, h: 100 })),
      t(touch({ ev: "start", now: 2000, lab: "finger", rx: 12, ry: 14 })),
    ])
    const size = summarize(s).contactSize
    expect(size.stylus?.pointerW?.median).toBe(5)
    expect(size.stylus?.pointerW?.max).toBe(6)
    expect(size.palm?.pointerH?.median).toBe(100)
    expect(size.finger?.touchRx?.median).toBe(12)
    expect(size.finger?.touchRy?.median).toBe(14)
  })
})

describe("state is plain JSON", () => {
  it("survives a JSON round trip with the same summary", () => {
    const s = feed([
      p(pointer({ ev: "down", now: 0 })),
      p(pointer({ ev: "move", now: 16 })),
      t(touch({ ev: "start", now: 20, tt: "stylus" })),
    ])
    settle(s)
    const copy = JSON.parse(JSON.stringify(s)) as AnalysisState
    expect(summarize(copy)).toEqual(summarize(s))
  })
})
