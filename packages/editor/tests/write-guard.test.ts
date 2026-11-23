import { describe, expect, it } from "vitest"
import { FIRST_RETRY_MS, MAX_RETRY_MS, WriteGuard } from "../src/storage/write-guard"

// A guard with a fake clock, a fake page and a store that fails on demand.
function setup() {
  let visible = true
  let failWrites = false
  let writes = 0
  let timers: { ms: number; run: () => void }[] = []
  const lines: string[] = []
  let release: (() => void) | null = null
  let hold = false
  const guard = new WriteGuard({
    name: "x-pdf-ink-1",
    visible: () => visible,
    writeState: async () => {
      writes++
      if (hold) await new Promise<void>((resolve) => (release = resolve))
      if (failWrites) throw new DOMException("refused", "ConstraintError")
    },
    log: (text) => lines.push(text),
    setTimer(run, ms) {
      const entry = { ms, run }
      timers.push(entry)
      return () => {
        timers = timers.filter((timer) => timer !== entry)
      }
    },
  })
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 10; i++) await Promise.resolve()
  }
  const fire = async (): Promise<void> => {
    const due = timers
    timers = []
    for (const timer of due) timer.run()
    await settle()
  }
  return {
    guard,
    lines,
    settle,
    fire,
    timers: () => timers,
    writes: () => writes,
    setVisible: (value: boolean) => (visible = value),
    setFail: (value: boolean) => (failWrites = value),
    holdWrites: (value: boolean) => (hold = value),
    finishWrite: () => release?.(),
  }
}

describe("the write guard", () => {
  it("does nothing while no write failed", async () => {
    const s = setup()
    expect(s.guard.dirty).toBe(false)
    expect(await s.guard.flush()).toBe(true)
    s.guard.shown()
    s.guard.hidden()
    await s.settle()
    expect(s.writes()).toBe(0)
    expect(s.lines).toEqual([])
  })

  it("logs the first failure of a run, writes the state after 0.5 s, and logs the retry", async () => {
    const s = setup()
    s.guard.failed("ConstraintError")
    s.guard.failed("ConstraintError")
    s.guard.failed("ConstraintError")
    expect(s.guard.dirty).toBe(true)
    expect(s.lines).toEqual(["x-pdf-ink-1 write failed: ConstraintError"])
    expect(s.timers().map((timer) => timer.ms)).toEqual([FIRST_RETRY_MS])
    await s.fire()
    expect(s.writes()).toBe(1)
    expect(s.guard.dirty).toBe(false)
    expect(s.lines[1]).toBe("x-pdf-ink-1 retry ok after 3 failed writes")
    expect(s.timers()).toEqual([])
  })

  it("keeps the log free of page content", async () => {
    const s = setup()
    s.guard.failed("QuotaExceededError")
    await s.fire()
    expect(s.lines.every((line) => /^x-pdf-ink-1 (write failed|retry ok|retry failed)/.test(line))).toBe(true)
  })

  it("waits longer after each failed retry, up to 30 s", async () => {
    const s = setup()
    s.setFail(true)
    s.guard.failed("ConstraintError")
    const waits: number[] = []
    for (let i = 0; i < 9; i++) {
      waits.push(s.timers()[0]?.ms ?? -1)
      await s.fire()
    }
    expect(waits).toEqual([500, 1000, 2000, 4000, 8000, 16_000, MAX_RETRY_MS, MAX_RETRY_MS, MAX_RETRY_MS])
    expect(s.guard.dirty).toBe(true)
    expect(s.lines.filter((line) => line.includes("retry failed: ConstraintError"))).toHaveLength(9)
  })

  it("does not retry on a timer while the page is hidden, and tries at once when it shows", async () => {
    const s = setup()
    s.setVisible(false)
    s.setFail(true)
    s.guard.failed("ConstraintError")
    await s.fire()
    expect(s.writes()).toBe(1)
    expect(s.timers()).toEqual([])
    s.setFail(false)
    s.setVisible(true)
    s.guard.shown()
    await s.settle()
    expect(s.writes()).toBe(2)
    expect(s.guard.dirty).toBe(false)
  })

  it("tries at once when the page goes to the background", async () => {
    const s = setup()
    s.setFail(true)
    s.guard.failed("ConstraintError")
    s.setVisible(false)
    s.setFail(false)
    s.guard.hidden()
    await s.settle()
    expect(s.writes()).toBe(1)
    expect(s.guard.dirty).toBe(false)
    expect(s.timers()).toEqual([])
  })

  it("stays dirty when a write fails while a retry runs", async () => {
    const s = setup()
    s.guard.failed("ConstraintError")
    s.holdWrites(true)
    void s.fire()
    await s.settle()
    s.guard.failed("ConstraintError")
    s.holdWrites(false)
    s.finishWrite()
    await s.settle()
    expect(s.guard.dirty).toBe(true)
    expect(s.lines.some((line) => line.includes("retry ok"))).toBe(false)
    await s.fire()
    expect(s.guard.dirty).toBe(false)
    expect(s.writes()).toBe(2)
  })

  it("flush writes at once and tells the result", async () => {
    const s = setup()
    s.setFail(true)
    s.guard.failed("ConstraintError")
    expect(await s.guard.flush()).toBe(false)
    s.setFail(false)
    expect(await s.guard.flush()).toBe(true)
  })

  it("calls a clean listener once, when the store is clean", async () => {
    const s = setup()
    let calls = 0
    s.guard.whenClean(() => calls++)
    expect(calls).toBe(1)
    s.guard.failed("ConstraintError")
    s.guard.whenClean(() => calls++)
    expect(calls).toBe(1)
    await s.fire()
    expect(calls).toBe(2)
    await s.guard.flush()
    expect(calls).toBe(2)
  })
})
