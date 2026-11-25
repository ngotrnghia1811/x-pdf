import { describe, expect, it } from "vitest"
import { ContentIndex, PLAN_DELAY_MS, type ContentDeps, type ContentFile, type ContentStore } from "../src/content-search/content-index"
import { makePlan, type FilePlan, type PlanFile } from "../src/content-search/page-plan"
import { makeRecord, type TextRecord } from "../src/content-search/text-record"
import type { PageEntry } from "../src/pages/page-model"

function entry(n: number): PageEntry {
  return { id: `p${n}`, inkKey: `page-p${n}`, source: { kind: "own", n }, width: 600, height: 800, rotation: 0, orderKey: `${n}`, bookmarked: false }
}

class FakeStore implements ContentStore {
  texts = new Map<string, TextRecord>()
  plans = new Map<string, FilePlan>()
  async allTexts() {
    return [...this.texts.values()]
  }
  async putText(record: TextRecord) {
    this.texts.set(record.sha, record)
  }
  async deleteText(sha: string) {
    this.texts.delete(sha)
  }
  async allPlans() {
    return [...this.plans.values()]
  }
  async putPlan(plan: FilePlan) {
    this.plans.set(plan.fileId, plan)
  }
  async deletePlan(id: string) {
    this.plans.delete(id)
  }
}

function file(id: string, sha: string, pages: number, over: Partial<ContentFile> = {}): ContentFile {
  return { id, sha256: sha, pageCount: pages, groupId: null, name: id, trashed: false, named: [sha], ...over }
}

interface Rig {
  index: ContentIndex
  store: FakeStore
  files: ContentFile[]
  bytes: Set<string>
  reads: string[]
  planReads: string[]
  texts: Map<string, string[]>
  waits: Array<() => void>
  idles: number
}

// A rig with a fake clock: a wait of 0 and the job gap resolve at once, the plan delay waits
// until the test calls `release`.
function rig(files: ContentFile[], texts: Record<string, string[]>): Rig {
  const store = new FakeStore()
  const state: Rig = { index: null as never, store, files, bytes: new Set(files.map((f) => f.sha256)), reads: [], planReads: [], texts: new Map(Object.entries(texts)), waits: [], idles: 0 }
  const deps: ContentDeps = {
    store,
    files: () => state.files,
    hasBytes: (sha) => state.bytes.has(sha),
    readText: async (sha) => {
      state.reads.push(sha)
      return state.texts.get(sha) ?? null
    },
    readPlan: async (f: PlanFile) => {
      state.planReads.push(f.id)
      return makePlan(f, Array.from({ length: f.pageCount }, (_, i) => entry(i + 1)))
    },
    idle: async () => {
      state.idles += 1
    },
    wait: (ms) => (ms >= PLAN_DELAY_MS ? new Promise<void>((resolve) => state.waits.push(resolve)) : Promise.resolve()),
  }
  state.index = new ContentIndex(deps)
  return state
}

async function settle(): Promise<void> {
  for (let i = 0; i < 40; i++) await Promise.resolve()
  await new Promise((resolve) => setTimeout(resolve, 0))
  for (let i = 0; i < 40; i++) await Promise.resolve()
}

describe("content index", () => {
  it("reads each PDF once and finds the words", async () => {
    const r = rig([file("fa", "sa", 2), file("fb", "sb", 1)], { sa: ["alpha beta", "gamma"], sb: ["beta beta"] })
    await r.index.start()
    await settle()
    expect(r.reads.sort()).toEqual(["sa", "sb"])
    expect(r.index.search("beta", () => true).map((h) => [h.fileId, h.count])).toEqual([
      ["fb", 2],
      ["fa", 1],
    ])
    expect(r.index.search("gamma", () => true).map((h) => h.lines[0]?.view)).toEqual([2])
    expect(r.index.state()).toMatchObject({ reading: false, done: 2, total: 2, missing: 0, loaded: true })
  })

  it("waits for a quiet moment before each job", async () => {
    const r = rig([file("fa", "sa", 1), file("fb", "sb", 1)], { sa: ["alpha"], sb: ["beta"] })
    await r.index.start()
    await settle()
    // Each file has one plan job and one text job, and the loop asks once more before it stops.
    expect(r.idles).toBeGreaterThanOrEqual(4)
    expect(r.reads.sort()).toEqual(["sa", "sb"])
  })

  it("stores the text and the plan, and a second start reads nothing", async () => {
    const r = rig([file("fa", "sa", 1)], { sa: ["alpha"] })
    await r.index.start()
    await settle()
    expect([...r.store.texts.keys()]).toEqual(["sa"])
    expect([...r.store.plans.keys()]).toEqual(["fa"])
    const again = rig([file("fa", "sa", 1)], { sa: ["alpha"] })
    again.store.texts = r.store.texts
    again.store.plans = r.store.plans
    await again.index.start()
    await settle()
    expect(again.reads).toEqual([])
    expect(again.planReads).toEqual([])
    expect(again.index.search("alpha", () => true).length).toBe(1)
  })

  it("reads a changed PDF again by its new SHA-256 and deletes the old text", async () => {
    const r = rig([file("fa", "sa", 1)], { sa: ["old words"], sb: ["new words"] })
    await r.index.start()
    await settle()
    expect(r.index.search("old", () => true).length).toBe(1)
    r.files = [file("fa", "sb", 1)]
    r.bytes = new Set(["sb"])
    await r.index.update()
    await settle()
    expect(r.reads).toEqual(["sa", "sb"])
    expect(r.index.search("old", () => true)).toEqual([])
    expect(r.index.search("new", () => true).length).toBe(1)
    expect([...r.store.texts.keys()]).toEqual(["sb"])
  })

  it("keeps the text of a PDF in the Trash and deletes it when the Trash is emptied", async () => {
    const r = rig([file("fa", "sa", 1), file("fb", "sb", 1)], { sa: ["alpha"], sb: ["alpha"] })
    await r.index.start()
    await settle()
    r.files = [file("fa", "sa", 1), file("fb", "sb", 1, { trashed: true })]
    await r.index.update()
    await settle()
    // The Trash is not searched, but the text stays.
    expect(r.index.search("alpha", () => true).map((h) => h.fileId)).toEqual(["fa"])
    expect(r.store.texts.has("sb")).toBe(true)
    r.files = [file("fa", "sa", 1)]
    await r.index.update()
    expect(r.store.texts.has("sb")).toBe(false)
    expect(r.store.plans.has("fb")).toBe(false)
    expect(r.index.state().total).toBe(1)
  })

  it("waits for a PDF that is not on this device and reads it when it arrives", async () => {
    const r = rig([file("fa", "sa", 1), file("fb", "sb", 1)], { sa: ["alpha"], sb: ["alpha"] })
    r.bytes.delete("sb")
    await r.index.start()
    await settle()
    expect(r.index.state()).toMatchObject({ done: 1, total: 1, missing: 1, reading: false })
    expect(r.reads).toEqual(["sa"])
    r.bytes.add("sb")
    await r.index.update()
    await settle()
    expect(r.reads).toEqual(["sa", "sb"])
    expect(r.index.state()).toMatchObject({ done: 2, total: 2, missing: 0 })
  })

  it("does not read while a PDF or a diagram is open and goes on when the list shows", async () => {
    const r = rig([file("fa", "sa", 1)], { sa: ["alpha"] })
    r.index.setActive(false)
    await r.index.start()
    await settle()
    expect(r.reads).toEqual([])
    expect(r.index.state().reading).toBe(false)
    r.index.setActive(true)
    await settle()
    expect(r.reads).toEqual(["sa"])
  })

  it("holds a read in the middle of a PDF at the page gap while a PDF is open", async () => {
    const r = rig([], {})
    // WHY a timer wait: the poll of the page gap must give the test a turn.
    const index = new ContentIndex({ ...r.index["deps"], wait: () => new Promise<void>((resolve) => setTimeout(resolve, 0)) })
    let passed = false
    index.setActive(false)
    const gap = index.pageGap().then(() => (passed = true))
    await settle()
    await settle()
    expect(passed).toBe(false)
    index.setActive(true)
    await gap
    expect(passed).toBe(true)
  })

  it("does not try a PDF that failed again in the same session", async () => {
    const r = rig([file("fa", "sa", 1), file("fb", "sb", 1)], { sb: ["alpha"] })
    await r.index.start()
    await settle()
    // "sa" has no text source: the read fails once.
    expect(r.reads.filter((sha) => sha === "sa").length).toBe(1)
    await r.index.update()
    await settle()
    expect(r.reads.filter((sha) => sha === "sa").length).toBe(1)
    expect(r.index.state()).toMatchObject({ done: 2, total: 2, reading: false })
    expect(r.store.texts.has("sa")).toBe(false)
  })

  it("keeps a failed read out of the store when the read throws", async () => {
    const r = rig([file("fa", "sa", 1)], {})
    const deps = (r.index as unknown as { deps: ContentDeps }).deps
    deps.readText = async () => {
      throw new Error("broken")
    }
    await r.index.start()
    await settle()
    expect(r.store.texts.size).toBe(0)
    expect(r.index.state().reading).toBe(false)
  })

  it("stores an empty record for a scanned PDF and finds nothing in it", async () => {
    const r = rig([file("fa", "sa", 2)], { sa: ["", ""] })
    await r.index.start()
    await settle()
    expect(r.store.texts.get("sa")).toEqual(makeRecord("sa", ["", ""]))
    expect(r.index.search("anything", () => true)).toEqual([])
  })

  it("reads the plan again after the page list changed, with one read for many changes", async () => {
    const r = rig([file("fa", "sa", 2)], { sa: ["one", "two"] })
    await r.index.start()
    await settle()
    expect(r.planReads).toEqual(["fa"])
    r.index.planChanged("fa")
    r.index.planChanged("fa")
    r.index.planChanged("fa")
    await settle()
    // Nothing runs before the wait ends.
    expect(r.planReads).toEqual(["fa"])
    for (const release of r.waits) release()
    await settle()
    expect(r.planReads).toEqual(["fa", "fa"])
  })

  it("uses the new plan: a page that is not in the plan has no match", async () => {
    const r = rig([file("fa", "sa", 2)], { sa: ["one", "needle"] })
    await r.index.start()
    await settle()
    expect(r.index.search("needle", () => true).length).toBe(1)
    const deps = (r.index as unknown as { deps: ContentDeps }).deps
    deps.readPlan = async (f) => makePlan(f, [entry(1)])
    r.index.planChanged("fa")
    for (const release of r.waits) release()
    await settle()
    expect(r.index.search("needle", () => true)).toEqual([])
  })

  it("filters the files with accept", async () => {
    const r = rig([file("fa", "sa", 1), file("fb", "sb", 1)], { sa: ["alpha"], sb: ["alpha"] })
    await r.index.start()
    await settle()
    expect(r.index.search("alpha", (f) => f.id === "fb").map((h) => h.fileId)).toEqual(["fb"])
  })

  it("searches what is read so far while it reads", async () => {
    const r = rig([file("fa", "sa", 1), file("fb", "sb", 1)], { sa: ["alpha"], sb: ["alpha"] })
    const deps = (r.index as unknown as { deps: ContentDeps }).deps
    const read = deps.readText
    let second: (() => void) | null = null
    deps.readText = async (sha) => {
      if (sha === "sb") await new Promise<void>((resolve) => (second = resolve))
      return read(sha)
    }
    await r.index.start()
    await settle()
    expect(r.index.state()).toMatchObject({ reading: true, done: 1, total: 2 })
    expect(r.index.search("alpha", () => true).map((h) => h.fileId)).toEqual(["fa"])
    ;(second as (() => void) | null)?.()
    await settle()
    expect(r.index.search("alpha", () => true).length).toBe(2)
    expect(r.index.state().reading).toBe(false)
  })

  it("tells the listeners about each change", async () => {
    const r = rig([file("fa", "sa", 1)], { sa: ["alpha"] })
    let calls = 0
    r.index.onChange(() => (calls += 1))
    await r.index.start()
    await settle()
    expect(calls).toBeGreaterThan(1)
  })

  it("reports the size of the text in characters", async () => {
    const r = rig([file("fa", "sa", 2)], { sa: ["abc", "de"] })
    await r.index.start()
    await settle()
    expect(r.index.chars()).toBe(5)
  })
})
