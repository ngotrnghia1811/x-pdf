import { describe, expect, it } from "vitest"
import type { IssueApi, VisualIssueList } from "../src/issues/issue-api"
import { IssuePanel } from "../src/issues/issues-section"
import type { IssueQueue } from "../src/issues/issue-queue"

// The panel behind the Settings tab "Visual issues" (Q-A 2:10.3 line 6).

const LIST: VisualIssueList = { open: 1, resolved: 0, reports: [] }

class FakeApi {
  lists = 0
  resolved: { id: string; note: string }[] = []
  pictures: string[] = []
  fail: unknown = null
  async list(): Promise<VisualIssueList> {
    this.lists += 1
    if (this.fail) throw this.fail
    return LIST
  }
  async resolve(id: string, note: string): Promise<void> {
    this.resolved.push({ id, note })
  }
  async picture(id: string): Promise<Blob> {
    this.pictures.push(id)
    return new Blob([id], { type: "image/png" })
  }
}

const changed: (() => void)[] = []
const fakeQueue = (waiting = 0): IssueQueue =>
  ({
    onChange: (listener: () => void) => {
      changed.push(listener)
      return () => undefined
    },
    waiting: async () => Array.from({ length: waiting }, (_, i) => ({ id: `w${i}`, body: {} })),
  }) as unknown as IssueQueue

function panelOf(api: FakeApi, clock: { now: number }, waiting = 0): IssuePanel {
  return new IssuePanel(api as unknown as IssueApi, fakeQueue(waiting), () => clock.now)
}

describe("the panel of the Visual issues tab", () => {
  it("asks the hub once in 5 seconds and again after that", async () => {
    const api = new FakeApi()
    const clock = { now: 1000 }
    const panel = panelOf(api, clock)
    await panel.refresh()
    await panel.refresh()
    clock.now += 4000
    await panel.refresh()
    expect(api.lists).toBe(1)
    clock.now += 2000
    await panel.refresh()
    expect(api.lists).toBe(2)
    await panel.refresh(true)
    expect(api.lists).toBe(3)
  })

  it("asks again after a send, also inside the 5 seconds", async () => {
    const api = new FakeApi()
    const clock = { now: 1000 }
    const panel = panelOf(api, clock)
    await panel.refresh()
    expect(api.lists).toBe(1)
    // The queue sent a report. The list on the hub changed.
    for (const listener of changed) listener()
    clock.now += 100
    await panel.refresh()
    expect(api.lists).toBe(2)
    await panel.refresh()
    expect(api.lists).toBe(2)
  })

  it("does not ask a hub that is off again for each key in the search box", async () => {
    const api = new FakeApi()
    api.fail = new TypeError("Failed to fetch")
    const clock = { now: 1000 }
    const panel = panelOf(api, clock)
    await panel.refresh()
    await panel.refresh()
    await panel.refresh()
    expect(api.lists).toBe(1)
    expect(panel.list).toBeNull()
  })

  it("turns a network fault into a plain sentence", async () => {
    const api = new FakeApi()
    const clock = { now: 1000 }
    const network = panelOf(api, clock)
    api.fail = new TypeError("Load failed")
    await network.refresh()
    expect(network.error).toBe("The hub did not answer.")
    const slow = panelOf(api, clock)
    api.fail = new DOMException("The operation was aborted.", "AbortError")
    await slow.refresh()
    expect(slow.error).toBe("The hub took too long to answer.")
    const refused = panelOf(api, clock)
    api.fail = new Error("The hub refused the report")
    await refused.refresh()
    expect(refused.error).toBe("The hub refused the report.")
  })

  it("keeps the list after a later error and clears the error after a good answer", async () => {
    const api = new FakeApi()
    const clock = { now: 1000 }
    const panel = panelOf(api, clock)
    await panel.refresh()
    expect(panel.list).toEqual(LIST)
    api.fail = new TypeError("Failed to fetch")
    await panel.refresh(true)
    expect(panel.list).toEqual(LIST)
    expect(panel.error).toBe("The hub did not answer.")
    api.fail = null
    await panel.refresh(true)
    expect(panel.error).toBeNull()
  })

  it("keeps a typed note, sends it trimmed at resolve and forgets it", async () => {
    const api = new FakeApi()
    const clock = { now: 1000 }
    const panel = panelOf(api, clock)
    panel.setNote("a", "  Fixed in commit 1a2b3c4.  ")
    await panel.refresh(true)
    expect(panel.note("a")).toBe("  Fixed in commit 1a2b3c4.  ")
    await panel.resolve("a")
    expect(api.resolved).toEqual([{ id: "a", note: "Fixed in commit 1a2b3c4." }])
    expect(panel.note("a")).toBe("")
    expect(api.lists).toBe(2)
  })

  it("counts the reports that wait on the device", async () => {
    const api = new FakeApi()
    const panel = panelOf(api, { now: 1 }, 3)
    expect(await panel.waiting()).toBe(3)
  })

  it("loads a picture once and keeps the newest 12", async () => {
    const api = new FakeApi()
    const panel = panelOf(api, { now: 1 })
    const first = await panel.picture("p0")
    expect(await panel.picture("p0")).toBe(first)
    expect(api.pictures).toEqual(["p0"])
    for (let i = 1; i <= 12; i += 1) await panel.picture(`p${i}`)
    // p0 was the oldest of 13. It left the cache and loads again.
    await panel.picture("p0")
    expect(api.pictures.filter((id) => id === "p0").length).toBe(2)
  })
})
