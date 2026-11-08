import { describe, expect, it } from "vitest"
import { BATCH_MS, ClientLog, MAX_LINES_PER_HOUR, MAX_WAITING, type LogLine } from "../src/app/client-log"

function setup(sendResult: () => boolean = () => true) {
  let now = 0
  let timers: { at: number; run: () => void }[] = []
  const sent: LogLine[][] = []
  const log = new ClientLog({
    now: () => now,
    setTimer(run, ms) {
      const entry = { at: now + ms, run }
      timers.push(entry)
      return () => {
        timers = timers.filter((timer) => timer !== entry)
      }
    },
    send: (_device, lines) => {
      sent.push(lines)
      return Promise.resolve(sendResult())
    },
    device: () => "ipad",
    context: () => "canvas=1M",
  })
  const advance = async (ms: number): Promise<void> => {
    now += ms
    const due = timers.filter((timer) => timer.at <= now)
    timers = timers.filter((timer) => timer.at > now)
    for (const timer of due) timer.run()
    for (let i = 0; i < 10; i++) await Promise.resolve()
  }
  return { log, sent, advance, setNow: (value: number) => (now = value) }
}

describe("the client log", () => {
  it("adds the context to each line and sends a batch after 5 s", async () => {
    const { log, sent, advance } = setup()
    log.add("render-failed", "page 3")
    log.add("render-failed", "page 4")
    expect(sent).toHaveLength(0)
    await advance(BATCH_MS)
    expect(sent).toHaveLength(1)
    expect(sent[0]?.map((line) => line.text)).toEqual(["page 3 | canvas=1M", "page 4 | canvas=1M"])
  })

  it("sends at most one request in 5 s", async () => {
    const { log, sent, advance } = setup()
    log.add("a", "1")
    await advance(BATCH_MS)
    log.add("b", "2")
    await advance(1000)
    expect(sent).toHaveLength(1)
    await advance(BATCH_MS)
    expect(sent).toHaveLength(2)
  })

  it("drops the lines over 200 an hour and notes it once", () => {
    const { log } = setup()
    for (let i = 0; i < MAX_LINES_PER_HOUR + 50; i++) log.add("x", String(i))
    // 200 lines wait, and the limit line replaces the oldest one.
    expect(log.pending).toBe(MAX_WAITING)
  })

  it("allows lines again after an hour", async () => {
    const { log, sent, advance, setNow } = setup()
    for (let i = 0; i < MAX_LINES_PER_HOUR; i++) log.add("x", String(i))
    await advance(BATCH_MS)
    setNow(3_700_000)
    log.add("late", "again")
    await advance(BATCH_MS * 20)
    expect(sent.at(-1)?.some((line) => line.kind === "late")).toBe(true)
  })

  it("keeps the lines in memory while the hub is not there and sends them later", async () => {
    let up = false
    const { log, sent, advance } = setup(() => up)
    log.add("a", "offline")
    await advance(BATCH_MS)
    expect(sent).toHaveLength(1)
    expect(log.pending).toBe(1)
    up = true
    await advance(BATCH_MS * 4)
    expect(sent.length).toBeGreaterThanOrEqual(2)
    expect(log.pending).toBe(0)
    expect(sent.at(-1)?.[0]?.kind).toBe("a")
  })

  it("holds 200 lines at most while offline", async () => {
    const { log, advance } = setup(() => false)
    for (let round = 0; round < 3; round++) {
      for (let i = 0; i < 100; i++) log.add("x", String(round * 100 + i))
      await advance(BATCH_MS * 20)
    }
    expect(log.pending).toBeLessThanOrEqual(MAX_WAITING)
  })
})
