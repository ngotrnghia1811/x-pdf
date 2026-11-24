import { describe, expect, it } from "vitest"
import { HOLD_BREAK_MS, HOLD_MS, HOLD_SLOP_PX, HoldDetector, type HoldClock } from "../src/ink/hold-detector"

// A clock that the test moves by hand, with the time that a break needs.
class TimedClock implements HoldClock {
  at = 0
  private next = 1
  private readonly timers = new Map<number, { at: number; callback: () => void }>()
  set(callback: () => void, ms: number): number {
    const id = this.next++
    this.timers.set(id, { at: this.at + ms, callback })
    return id
  }
  clear(id: number): void {
    this.timers.delete(id)
  }
  time(): number {
    return this.at
  }
  advance(ms: number): void {
    const end = this.at + ms
    for (;;) {
      const due = [...this.timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0]
      if (!due) break
      this.timers.delete(due[0])
      this.at = due[1].at
      due[1].callback()
    }
    this.at = end
  }
}

function setup() {
  const clock = new TimedClock()
  const breaks: Array<{ paused: number; moved: number }> = []
  let held = 0
  const hold = new HoldDetector(() => (held += 1), clock, HOLD_MS, HOLD_SLOP_PX, (paused, moved) => breaks.push({ paused, moved }))
  return { clock, breaks, hold, held: () => held }
}

describe("a hold that the pen broke (unit 4.12 part C)", () => {
  it("reports a move over the slop after a pause of 300 ms or more", () => {
    const { clock, breaks, hold } = setup()
    hold.start(0, 0)
    clock.advance(HOLD_BREAK_MS)
    hold.move(0, 6)
    expect(breaks).toEqual([{ paused: HOLD_BREAK_MS, moved: 6 }])
  })

  it("does not report a pause shorter than 300 ms", () => {
    const { clock, breaks, hold } = setup()
    hold.start(0, 0)
    clock.advance(HOLD_BREAK_MS - 1)
    hold.move(0, 20)
    expect(breaks).toEqual([])
  })

  it("does not report a move inside the slop", () => {
    const { clock, breaks, hold } = setup()
    hold.start(0, 0)
    clock.advance(400)
    hold.move(HOLD_SLOP_PX, 0)
    expect(breaks).toEqual([])
  })

  it("measures the pause from the last restart, not from the pen down", () => {
    const { clock, breaks, hold } = setup()
    hold.start(0, 0)
    clock.advance(100)
    hold.move(10, 0)
    clock.advance(299)
    hold.move(30, 0)
    expect(breaks).toEqual([])
    clock.advance(350)
    hold.move(60, 0)
    expect(breaks).toEqual([{ paused: 350, moved: 30 }])
  })

  it("reports once for each stroke", () => {
    const { clock, breaks, hold } = setup()
    hold.start(0, 0)
    clock.advance(400)
    hold.move(0, 10)
    clock.advance(400)
    hold.move(0, 30)
    expect(breaks.length).toBe(1)
    hold.stop()
    hold.start(0, 0)
    clock.advance(400)
    hold.move(0, 10)
    expect(breaks.length).toBe(2)
  })

  it("does not report after the hold fired", () => {
    const { clock, breaks, hold, held } = setup()
    hold.start(0, 0)
    clock.advance(HOLD_MS)
    expect(held()).toBe(1)
    hold.move(0, 30)
    expect(breaks).toEqual([])
  })

  it("still restarts the timer as before", () => {
    const { clock, hold, held } = setup()
    hold.start(0, 0)
    clock.advance(400)
    hold.move(0, 10)
    clock.advance(499)
    expect(held()).toBe(0)
    clock.advance(1)
    expect(held()).toBe(1)
  })

  it("reports nothing when the clock has no time or no callback is given", () => {
    const plain: HoldClock = { set: (callback, ms) => globalThis.setTimeout(callback, ms) as unknown as number, clear: (id) => globalThis.clearTimeout(id) }
    const seen: number[] = []
    const noTime = new HoldDetector(() => undefined, plain, HOLD_MS, HOLD_SLOP_PX, () => seen.push(1))
    noTime.start(0, 0)
    noTime.move(0, 50)
    noTime.stop()
    const clock = new TimedClock()
    const noCall = new HoldDetector(() => undefined, clock)
    noCall.start(0, 0)
    clock.advance(400)
    noCall.move(0, 50)
    expect(seen).toEqual([])
  })
})
