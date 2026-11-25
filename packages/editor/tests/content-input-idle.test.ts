import { describe, expect, it } from "vitest"
import { inputIdle, QUIET_MS, QUIET_POLL_MS } from "../src/content-search/input-idle"

// A fake clock: a wait moves the time at once.
function clock(start = 10_000) {
  const state = { time: start, hiddenNow: false, waits: 0 }
  return {
    state,
    clock: {
      now: () => state.time,
      wait: async (ms: number) => {
        state.waits += 1
        state.time += ms
      },
      hidden: () => state.hiddenNow,
    },
  }
}

describe("inputIdle", () => {
  it("is quiet at once when nobody touched the page", async () => {
    const { clock: c, state } = clock()
    await inputIdle(c).idle()
    expect(state.waits).toBe(0)
  })

  it("waits until the quiet time after a touch has passed", async () => {
    const { clock: c, state } = clock()
    const watch = inputIdle(c)
    watch.touch()
    const touched = state.time
    await watch.idle()
    expect(state.time - touched).toBeGreaterThanOrEqual(QUIET_MS)
    expect(state.time - touched).toBeLessThan(QUIET_MS + QUIET_POLL_MS)
  })

  it("waits longer when a touch comes during the wait", async () => {
    const { clock: c, state } = clock()
    const watch = inputIdle(c)
    watch.touch()
    let touchedAgain = 0
    const wait = c.wait
    c.wait = async (ms: number) => {
      await wait(ms)
      if (touchedAgain < 2) {
        touchedAgain += 1
        watch.touch()
      }
    }
    const start = state.time
    await watch.idle()
    expect(state.time - start).toBeGreaterThanOrEqual(QUIET_MS + 2 * QUIET_POLL_MS)
  })

  it("waits while the page is hidden", async () => {
    const { clock: c, state } = clock()
    state.hiddenNow = true
    const watch = inputIdle(c)
    const wait = c.wait
    c.wait = async (ms: number) => {
      await wait(ms)
      if (state.waits >= 3) state.hiddenNow = false
    }
    await watch.idle()
    expect(state.waits).toBe(3)
  })
})
