import { describe, expect, it } from "vitest"
import { clipTo, watchCopies } from "../src/issues/capture-canvases"
import { SETTLE_MAX_MS, SETTLE_QUIET_MS, SETTLE_STEP_MS, drawSettled, hashBytes } from "../src/issues/capture-settle"

// The parts of the picture of a visual issue that need no browser (unit 4.12 part D, Q-A 2:12.6).
// The browser steps are P12-1 to P12-11 (scripts/check-editor-issue-picture.mjs).

// A clock that the wait moves.
function clock() {
  let now = 0
  return {
    now: () => now,
    wait: (ms: number) => {
      now += ms
      return Promise.resolve()
    },
  }
}

describe("hashBytes", () => {
  it("gives the same text for the same bytes and another text for one changed byte", () => {
    const a = new Uint8ClampedArray([1, 2, 3, 4, 5, 6, 7, 8])
    const b = new Uint8ClampedArray([1, 2, 3, 4, 5, 6, 7, 9])
    expect(hashBytes(a)).toBe(hashBytes(new Uint8ClampedArray(a)))
    expect(hashBytes(a)).not.toBe(hashBytes(b))
  })

  it("tells a plain picture from one with a little ink", () => {
    const plain = new Uint8ClampedArray(160 * 120 * 4).fill(255)
    const inked = new Uint8ClampedArray(plain)
    inked[4000] = 250
    expect(hashBytes(plain)).not.toBe(hashBytes(inked))
  })
})

describe("drawSettled", () => {
  it("stops after the quiet time when the picture never changes", async () => {
    const time = clock()
    let draws = 0
    const result = await drawSettled({ draw: () => (draws += 1, "same"), wait: time.wait, now: time.now })
    // Draws at 0, 150, 300 and 450 ms. The picture changed at 0 ms, so 450 ms of quiet ends the loop.
    expect(result).toEqual({ draws: SETTLE_QUIET_MS / SETTLE_STEP_MS + 1, settled: true })
    expect(draws).toBe(4)
  })

  it("waits on while the picture changes, as WebKit does when it loads the canvases late", async () => {
    const time = clock()
    // The first draw is plain. The page and the ink arrive at 300 ms and the text at 600 ms.
    const hashes = (at: number): string => (at < 300 ? "plain" : at < 600 ? "page and ink" : "all")
    const result = await drawSettled({ draw: () => hashes(time.now()), wait: time.wait, now: time.now })
    expect(result.settled).toBe(true)
    // The last change is at 600 ms, so the loop ends at 1,050 ms: draws at 0, 150, ... 1,050.
    expect(time.now()).toBe(600 + SETTLE_QUIET_MS)
    expect(result.draws).toBe((600 + SETTLE_QUIET_MS) / SETTLE_STEP_MS + 1)
  })

  it("stops at the longest wait when the picture never settles", async () => {
    const time = clock()
    let n = 0
    const result = await drawSettled({ draw: () => String((n += 1)), wait: time.wait, now: time.now })
    expect(result.settled).toBe(false)
    expect(time.now()).toBeGreaterThanOrEqual(SETTLE_MAX_MS)
    expect(time.now()).toBeLessThan(SETTLE_MAX_MS + SETTLE_STEP_MS)
  })

  it("uses the steps and the times that the caller gives", async () => {
    const time = clock()
    const result = await drawSettled({ draw: () => "same", wait: time.wait, now: time.now, stepMs: 10, quietMs: 30, maxMs: 1000 })
    expect(result).toEqual({ draws: 4, settled: true })
    expect(time.now()).toBe(30)
  })
})

describe("watchCopies", () => {
  interface Fake {
    width: number
    height: number
    name: string
  }
  function proto(results: Record<string, string | Error>) {
    return {
      toDataURL(this: Fake): string {
        const result = results[this.name] ?? "data:image/png;base64,AAAA"
        if (result instanceof Error) throw result
        return result
      },
    }
  }

  it("counts the copies and the empty copies, and keeps the canvases that failed", () => {
    const p = proto({ empty: "data:," })
    const watch = watchCopies<Fake>(p)
    const page = { width: 100, height: 100, name: "page" }
    const ink = { width: 100, height: 100, name: "empty" }
    expect(p.toDataURL.call(page)).toBe("data:image/png;base64,AAAA")
    expect(p.toDataURL.call(ink)).toBe("data:,")
    expect(watch.stats.copied).toBe(2)
    expect(watch.stats.empty).toBe(1)
    expect(watch.stats.failed).toEqual([ink])
  })

  it("does not count a canvas with no pixels", () => {
    const p = proto({ none: "data:," })
    const watch = watchCopies<Fake>(p)
    p.toDataURL.call({ width: 0, height: 0, name: "none" })
    expect(watch.stats).toEqual({ copied: 0, empty: 0, failed: [] })
  })

  it("turns a throw into an empty copy, so the capture goes on", () => {
    const p = proto({ bad: new Error("canvas refused") })
    const watch = watchCopies<Fake>(p)
    const bad = { width: 10, height: 10, name: "bad" }
    expect(p.toDataURL.call(bad)).toBe("data:,")
    expect(watch.stats.empty).toBe(1)
    expect(watch.stats.failed).toEqual([bad])
  })

  it("puts the first toDataURL back at stop", () => {
    const p = proto({})
    const first = p.toDataURL
    const watch = watchCopies<Fake>(p)
    expect(p.toDataURL).not.toBe(first)
    watch.stop()
    expect(p.toDataURL).toBe(first)
    watch.stop()
    expect(p.toDataURL).toBe(first)
  })
})

describe("clipTo", () => {
  const box = { left: 10, top: 10, right: 110, bottom: 60 }
  it("keeps a box that lies inside every clip", () => {
    expect(clipTo(box, [{ left: 0, top: 0, right: 500, bottom: 500 }])).toEqual(box)
  })

  it("cuts a box at the edges of the clips", () => {
    expect(clipTo(box, [{ left: 50, top: 0, right: 500, bottom: 30 }, { left: 0, top: 20, right: 90, bottom: 500 }])).toEqual({ left: 50, top: 20, right: 90, bottom: 30 })
  })

  it("gives null when nothing is left", () => {
    expect(clipTo(box, [{ left: 200, top: 0, right: 300, bottom: 500 }])).toBeNull()
    expect(clipTo(box, [{ left: 0, top: 60, right: 500, bottom: 90 }])).toBeNull()
  })
})
