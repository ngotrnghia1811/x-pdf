import { describe, expect, it } from "vitest"
import { CanvasBudget, chooseWithinBudget } from "../src/viewer/canvas-budget"
import type { OpenPdf } from "../src/viewer/pdf-document"
import { RenderTimeout, RestartLimit, guardRender, isWorkerFailure, type Timers } from "../src/viewer/render-guard"
import { needsRender, type RenderState } from "../src/viewer/render-plan"
import { makeResilientPdf } from "../src/viewer/resilient-pdf"

// A clock that tests move by hand.
class FakeClock implements Timers {
  now = 0
  private timers: { at: number; run: () => void; id: number }[] = []
  private next = 1
  setTimer(run: () => void, ms: number): () => void {
    const id = this.next++
    this.timers.push({ at: this.now + ms, run, id })
    return () => {
      this.timers = this.timers.filter((timer) => timer.id !== id)
    }
  }
  advance(ms: number): void {
    this.now += ms
    const due = this.timers.filter((timer) => timer.at <= this.now)
    this.timers = this.timers.filter((timer) => timer.at > this.now)
    for (const timer of due) timer.run()
  }
}

const flush = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) await Promise.resolve()
}

describe("guardRender", () => {
  it("passes the result of a render that ends in time", async () => {
    const clock = new FakeClock()
    const result = guardRender(Promise.resolve(true), 8000, clock)
    await expect(result).resolves.toBe(true)
  })

  it("rejects with RenderTimeout when the render never ends", async () => {
    const clock = new FakeClock()
    const result = guardRender(new Promise<boolean>(() => undefined), 8000, clock)
    clock.advance(7999)
    let state = "waiting"
    result.then(
      () => (state = "done"),
      (error: unknown) => (state = error instanceof RenderTimeout ? "timeout" : "other"),
    )
    await flush()
    expect(state).toBe("waiting")
    clock.advance(2)
    await flush()
    expect(state).toBe("timeout")
  })

  it("passes the error of a render that fails", async () => {
    const clock = new FakeClock()
    await expect(guardRender(Promise.reject(new Error("boom")), 8000, clock)).rejects.toThrow("boom")
  })
})

describe("RestartLimit", () => {
  it("allows 3 restarts in a minute and allows one more after the minute", () => {
    let now = 0
    const limit = new RestartLimit(3, 60_000, () => now)
    expect([limit.allow(), limit.allow(), limit.allow(), limit.allow()]).toEqual([true, true, true, false])
    now = 59_000
    expect(limit.allow()).toBe(false)
    now = 60_001
    expect(limit.allow()).toBe(true)
  })

  it("knows a worker failure by its message", () => {
    expect(isWorkerFailure(new Error("Worker was terminated"))).toBe(true)
    expect(isWorkerFailure(new Error("Transport destroyed"))).toBe(true)
    expect(isWorkerFailure(new Error("Invalid PDF structure"))).toBe(false)
  })
})

// A fake document. `hang` makes the render never end.
function fakeDoc(name: string, behavior: { hang?: boolean } = {}): OpenPdf & { destroyed: boolean; renders: number } {
  const doc = {
    name,
    destroyed: false,
    renders: 0,
    pageCount: 3,
    sizes: [{ width: 100, height: 100 }],
    renderPage() {
      doc.renders += 1
      return behavior.hang ? new Promise<boolean>(() => undefined) : Promise.resolve(true)
    },
    outline: () => Promise.resolve([]),
    textItems: () => Promise.resolve([]),
    releasePage: () => undefined,
    viewTransform: () => null,
    destroy() {
      doc.destroyed = true
      return Promise.resolve()
    },
  }
  return doc
}

describe("the watchdog (makeResilientPdf)", () => {
  function setup(first: ReturnType<typeof fakeDoc>, reopen: () => Promise<OpenPdf>) {
    const clock = new FakeClock()
    const log: string[] = []
    const pdf = makeResilientPdf(first, { reopen, log: (kind) => log.push(kind), timers: clock, now: () => clock.now, timeoutMs: () => 8000 })
    return { clock, log, pdf }
  }
  const canvas = {} as HTMLCanvasElement

  it("cancels a render that hangs, logs it, opens the PDF again and tells the listeners", async () => {
    const stuck = fakeDoc("stuck", { hang: true })
    const fresh = fakeDoc("fresh")
    let reopened = 0
    const { clock, log, pdf } = setup(stuck, () => {
      reopened += 1
      return Promise.resolve(fresh)
    })
    let restarts = 0
    pdf.onRestart?.(() => (restarts += 1))
    const render = pdf.renderPage(0, canvas, 1)
    const outcome = render.then(
      () => "done",
      (error: unknown) => (error instanceof RenderTimeout ? "timeout" : "other"),
    )
    clock.advance(8001)
    expect(await outcome).toBe("timeout")
    await flush()
    expect(stuck.destroyed).toBe(true)
    expect(reopened).toBe(1)
    expect(restarts).toBe(1)
    expect(log).toEqual(["render-timeout", "restart", "restart-done"])
    // The next render goes to the new document and ends.
    await expect(pdf.renderPage(0, canvas, 1)).resolves.toBe(true)
    expect(fresh.renders).toBe(1)
  })

  it("restarts at most 3 times in a minute", async () => {
    let docs = 0
    const makeHanging = (): ReturnType<typeof fakeDoc> => {
      docs += 1
      return fakeDoc(`hang-${docs}`, { hang: true })
    }
    const { clock, log, pdf } = setup(makeHanging(), () => Promise.resolve(makeHanging()))
    for (let i = 0; i < 5; i++) {
      const render = pdf.renderPage(0, canvas, 1).catch(() => undefined)
      clock.advance(8001)
      await render
      await flush()
    }
    expect(log.filter((kind) => kind === "restart")).toHaveLength(3)
    expect(log.filter((kind) => kind === "restart-refused")).toHaveLength(2)
    expect(docs).toBe(4)
  })

  it("keeps working when the new document does not open", async () => {
    const { clock, log, pdf } = setup(fakeDoc("stuck", { hang: true }), () => Promise.reject(new Error("no bytes")))
    const render = pdf.renderPage(0, canvas, 1).catch(() => undefined)
    clock.advance(8001)
    await render
    await flush()
    expect(log).toContain("restart-failed")
  })

  it("restarts after a worker failure and passes on a plain error", async () => {
    const failing = { ...fakeDoc("failing"), renderPage: () => Promise.reject(new Error("Worker was terminated")) } as OpenPdf
    const { log, pdf } = setup(failing as ReturnType<typeof fakeDoc>, () => Promise.resolve(fakeDoc("fresh")))
    await expect(pdf.renderPage(0, canvas, 1)).rejects.toThrow("Worker was terminated")
    await flush()
    expect(log).toEqual(["worker-failure", "restart", "restart-done"])
  })
})

describe("the retry note (needsRender)", () => {
  const state: RenderState = { zooming: false, waiting: false, failed: false, wanted: 2, shown: 0, rendering: 0 }

  it("renders a wanted page that has no canvas", () => {
    expect(needsRender(state)).toBe(true)
  })

  it("does not render a failed page by itself, so the note stays until a tap", () => {
    expect(needsRender({ ...state, failed: true })).toBe(false)
    // The tap clears the failure and forgets the render.
    expect(needsRender({ ...state, failed: false })).toBe(true)
  })

  it("starts no second render while one runs at the same scale", () => {
    expect(needsRender({ ...state, rendering: 2 })).toBe(false)
    expect(needsRender({ ...state, rendering: 1 })).toBe(true)
  })

  it("waits during a zoom and while the bytes are missing", () => {
    expect(needsRender({ ...state, zooming: true })).toBe(false)
    expect(needsRender({ ...state, waiting: true })).toBe(false)
  })

  it("renders again when the scale changes", () => {
    expect(needsRender({ ...state, shown: 2 })).toBe(false)
    expect(needsRender({ ...state, shown: 1 })).toBe(true)
  })
})

describe("the canvas budget", () => {
  it("adds up the owners and removes an owner with 0", () => {
    const budget = new CanvasBudget(1000)
    budget.set("page:a", 300)
    budget.set("thumb:1", 50)
    budget.set("live", 100)
    expect(budget.total()).toBe(450)
    expect(budget.totalOutside("page:")).toBe(150)
    budget.set("page:a", 0)
    expect(budget.total()).toBe(150)
    expect(budget.count()).toBe(2)
  })

  it("keeps the visible pages and drops the neighbors that do not fit", () => {
    const pages = [
      { index: 0, visible: false, cost: 400 },
      { index: 1, visible: true, cost: 400 },
      { index: 2, visible: false, cost: 400 },
    ]
    expect([...chooseWithinBudget(pages, 100, 1300)].sort()).toEqual([0, 1, 2])
    expect([...chooseWithinBudget(pages, 100, 900)].sort()).toEqual([0, 1])
    expect([...chooseWithinBudget(pages, 100, 600)]).toEqual([1])
  })

  it("keeps a visible page also when it alone passes the limit", () => {
    expect([...chooseWithinBudget([{ index: 4, visible: true, cost: 5000 }], 0, 1000)]).toEqual([4])
  })
})
