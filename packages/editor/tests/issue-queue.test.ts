import { describe, expect, it } from "vitest"
import { IssueQueue, type OutboxStore, type QueuedReport, type SendOutcome } from "../src/issues/issue-queue"

class MemoryStore implements OutboxStore {
  readonly reports = new Map<string, QueuedReport>()
  failPut = false
  async put(report: QueuedReport): Promise<void> {
    if (this.failPut) throw new Error("The storage is full.")
    this.reports.set(report.id, report)
  }
  async remove(id: string): Promise<void> {
    this.reports.delete(id)
  }
  async all(): Promise<QueuedReport[]> {
    return [...this.reports.values()].sort((a, b) => a.id.localeCompare(b.id))
  }
}

const report = (id: string): QueuedReport => ({ id, body: { id, comment: "text" } })

describe("the queue of waiting reports", () => {
  it("sends a report and removes it from the store after the hub took it", async () => {
    const store = new MemoryStore()
    const sent: string[] = []
    const queue = new IssueQueue(store, async (body) => {
      sent.push(String(body["id"]))
      return { kind: "sent" }
    })
    expect(await queue.add(report("a"))).toBe("sent")
    expect(sent).toEqual(["a"])
    expect(store.reports.size).toBe(0)
  })

  it("keeps the report when the hub is not reachable and sends it later", async () => {
    const store = new MemoryStore()
    let reachable = false
    const sent: string[] = []
    const queue = new IssueQueue(store, async (body) => {
      if (!reachable) return { kind: "retry" }
      sent.push(String(body["id"]))
      return { kind: "sent" }
    })
    expect(await queue.add(report("a"))).toBe("waiting")
    expect(store.reports.has("a")).toBe(true)
    expect((await queue.waiting()).length).toBe(1)
    reachable = true
    await queue.flush()
    expect(sent).toEqual(["a"])
    expect(store.reports.size).toBe(0)
  })

  it("keeps the report when the send throws", async () => {
    const store = new MemoryStore()
    const queue = new IssueQueue(store, async () => {
      throw new Error("network")
    })
    expect(await queue.add(report("a"))).toBe("waiting")
    expect(store.reports.size).toBe(1)
  })

  it("keeps the report in the store before the first try", async () => {
    const store = new MemoryStore()
    let seenInStore = false
    const queue = new IssueQueue(store, async (body) => {
      seenInStore = store.reports.has(String(body["id"]))
      return { kind: "sent" }
    })
    await queue.add(report("a"))
    expect(seenInStore).toBe(true)
  })

  it("throws when the store cannot keep the report, and sends nothing", async () => {
    const store = new MemoryStore()
    store.failPut = true
    let calls = 0
    const queue = new IssueQueue(store, async () => {
      calls += 1
      return { kind: "sent" }
    })
    await expect(queue.add(report("a"))).rejects.toThrow("storage is full")
    expect(calls).toBe(0)
  })

  it("never sends one report twice at the same time", async () => {
    const store = new MemoryStore()
    let open = 0
    let worst = 0
    let total = 0
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => (release = resolve))
    const queue = new IssueQueue(store, async () => {
      open += 1
      total += 1
      worst = Math.max(worst, open)
      await gate
      open -= 1
      return { kind: "sent" } as SendOutcome
    })
    await store.put(report("a"))
    const runs = [queue.flush(), queue.flush(), queue.flush()]
    release()
    await Promise.all(runs)
    expect(worst).toBe(1)
    expect(total).toBe(1)
    expect(store.reports.size).toBe(0)
  })

  it("runs once more for a report that came during a flush", async () => {
    const store = new MemoryStore()
    const sent: string[] = []
    let first = true
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => (release = resolve))
    const queue = new IssueQueue(store, async (body) => {
      if (first) {
        first = false
        await gate
      }
      sent.push(String(body["id"]))
      return { kind: "sent" }
    })
    await store.put(report("a"))
    const run = queue.flush()
    await store.put(report("b"))
    const again = queue.flush()
    release()
    await Promise.all([run, again])
    expect(sent.sort()).toEqual(["a", "b"])
  })

  it("stops at the first report that cannot go, so the order stays", async () => {
    const store = new MemoryStore()
    const tried: string[] = []
    const queue = new IssueQueue(store, async (body) => {
      tried.push(String(body["id"]))
      return { kind: "retry" }
    })
    await store.put(report("a"))
    await store.put(report("b"))
    await queue.flush()
    expect(tried).toEqual(["a"])
    expect(store.reports.size).toBe(2)
  })

  it("marks a report that the hub refuses for good, keeps it and never sends it again", async () => {
    const store = new MemoryStore()
    const lines: string[] = []
    let calls = 0
    const queue = new IssueQueue(
      store,
      async (body) => {
        calls += 1
        return body["id"] === "a" ? { kind: "refused", reason: "The picture is not a PNG." } : { kind: "sent" }
      },
      (text) => lines.push(text),
    )
    await store.put(report("a"))
    await store.put(report("b"))
    await queue.flush()
    await queue.flush()
    expect(calls).toBe(2)
    expect(store.reports.get("a")?.refused).toBe("The picture is not a PNG.")
    expect(store.reports.has("b")).toBe(false)
    expect((await queue.refused()).map((r) => r.id)).toEqual(["a"])
    expect(await queue.waiting()).toEqual([])
    expect(lines[0]).toContain("refused")
  })

  it("keeps a report and goes on when the store fails while it removes a report", async () => {
    const store = new MemoryStore()
    const lines: string[] = []
    store.remove = async () => {
      throw new Error("remove failed")
    }
    const queue = new IssueQueue(store, async () => ({ kind: "sent" }), (text) => lines.push(text))
    await store.put(report("a"))
    await expect(queue.flush()).resolves.toBeUndefined()
    expect(store.reports.size).toBe(1)
    expect(lines[0]).toContain("flush failed")
  })

  it("tells the listeners after a flush", async () => {
    const store = new MemoryStore()
    const queue = new IssueQueue(store, async () => ({ kind: "sent" }))
    let calls = 0
    const stop = queue.onChange(() => (calls += 1))
    await queue.add(report("a"))
    expect(calls).toBe(1)
    stop()
    await queue.flush()
    expect(calls).toBe(1)
  })
})
