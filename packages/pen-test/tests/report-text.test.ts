import { describe, expect, it } from "vitest"
import { addInputToFrame, addPointer, addTouch, createState, settle } from "../src/analysis"
import { formatLog } from "../src/report-text"
import type { PenTestLog } from "../src/types"
import { pointer, touch } from "./helpers"

function makeLog(analysis: PenTestLog["analysis"]): PenTestLog {
  return {
    version: 1,
    sessionId: "session-1",
    deviceLabel: "mini5",
    startedAt: "2026-11-06T10:00:00.000Z",
    sentAt: "2026-11-06T10:02:00.000Z",
    durationMs: 120_000,
    strokes: 12,
    settings: { deviceLabel: "mini5", path: "pointer", drawWith: "auto", pressure: "auto", label: "stylus" },
    device: {
      userAgent: "Mozilla/5.0 (iPad; CPU OS 18_2 like Mac OS X)",
      platform: "iPad",
      maxTouchPoints: 5,
      screen: { w: 744, h: 1133 },
      inner: { w: 744, h: 1000 },
      dpr: 2,
      navigatorStandalone: true,
      displayModeStandalone: true,
      hasCoalesced: true,
      hasPredicted: true,
      hasTouchEvent: true,
      frameRate: 60,
    },
    pdf: { ok: true, error: null },
    analysis,
    raw: { pointer: { total: 0, head: [], tail: [] }, touch: { total: 0, head: [], tail: [] } },
  }
}

describe("formatLog", () => {
  it("prints each number of the card for a pen session", () => {
    const s = createState()
    // A pen stroke with a pointerdown and a stylus touchstart: not lost.
    addPointer(s, pointer({ ev: "down", now: 1000, pr: 0.2, tx: 4 }))
    addTouch(s, touch({ ev: "start", now: 1002, tt: "stylus" }))
    for (let i = 1; i <= 20; i++) addPointer(s, pointer({ ev: "move", now: 1000 + i * 16, pr: 0.2 + i * 0.03, tx: 4 + i, co: 2, dup: i % 5 === 0 ? 1 : 0 }))
    addPointer(s, pointer({ ev: "up", now: 1400, pr: 0 }))
    addTouch(s, touch({ ev: "end", now: 1401, tt: "stylus" }))
    // A second stylus touch without a pen pointerdown: one lost pen-down.
    addTouch(s, touch({ ev: "start", now: 5000, id: 2, tt: "stylus" }))
    addTouch(s, touch({ ev: "end", now: 5400, id: 2, tt: "stylus" }))
    // One two-finger tap.
    for (const [i, id] of [10, 11].entries()) addTouch(s, touch({ ev: "start", now: 8000 + i, id, x: 100 + i * 60 }))
    for (const [i, id] of [10, 11].entries()) addTouch(s, touch({ ev: "end", now: 8080 + i, id, x: 100 + i * 60 }))
    for (const ms of [5, 9, 14]) addInputToFrame(s, "pointer", ms)
    settle(s)

    const text = formatLog(makeLog(s), "file.json")
    expect(text).toContain("=== mini5 === file.json")
    expect(text).toContain("Session: 120 s, 12 strokes drawn")
    expect(text).toContain("Home Screen web app (standalone): yes")
    expect(text).toContain("Frame rate: 60 fps")
    expect(text).toContain("Stylus type guess: ACTIVE STYLUS")
    expect(text).toContain("pressure 0.2 to 0.8, varies: yes")
    expect(text).toContain("seen: yes")
    expect(text).toContain("Duplicate coalesced samples: 4 of 40 (10%)")
    expect(text).toContain("pointer path, input-to-frame: median 9 ms, p95 13.5 ms, max 14 ms (n=3)")
    expect(text).toContain("NOT the full pen-to-pixel delay")
    expect(text).toContain('Lost pen-downs (touchstart "stylus" with no pen pointerdown within 50 ms): 1')
    expect(text).toContain("Gaps over 100 ms")
    expect(text).toContain("direct, 2 finger(s): 1 taps, 0 double, 0 triple or more")
    expect(text).toContain("stylus: pointer 1 (p95 1) x 1 (p95 1)")
  })

  it("says clearly when the PDF did not render", () => {
    const log = makeLog(createState())
    log.pdf = { ok: false, error: "boom" }
    const text = formatLog(log, "x.json")
    expect(text).toContain("PDF page: did NOT render (boom)")
    expect(text).toContain("NO CONTACT SEEN")
  })
})
