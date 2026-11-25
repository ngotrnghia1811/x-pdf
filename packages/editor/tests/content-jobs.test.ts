import { describe, expect, it } from "vitest"
import { failKey, nextJob, progress, type Job, type JobState } from "../src/content-search/jobs"
import { makePlan } from "../src/content-search/page-plan"
import type { PageEntry } from "../src/pages/page-model"

function entry(id: string, source: PageEntry["source"]): PageEntry {
  return { id, inkKey: `page-${id}`, source, width: 600, height: 800, rotation: 0, orderKey: id, bookmarked: false }
}

const a = { id: "fa", sha256: "sa", pageCount: 1 }
const b = { id: "fb", sha256: "sb", pageCount: 1 }
const own = entry("p", { kind: "own", n: 1 })
const joined = entry("j", { kind: "joined", sha256: "sj", n: 1 })

function state(over: Partial<JobState> = {}): JobState {
  return { plans: new Map(), stale: new Set(), texts: new Set(), bytes: () => true, failed: new Set(), ...over }
}

describe("next job", () => {
  it("reads the plan of a file first", () => {
    expect(nextJob([a, b], state())).toEqual({ kind: "plan", file: a })
  })

  it("reads the text of the own PDF after the plan", () => {
    const plans = new Map([["fa", makePlan(a, [own])]])
    expect(nextJob([a], state({ plans }))).toEqual({ kind: "text", sha: "sa" })
  })

  it("reads the PDFs of joined pages after the own PDF", () => {
    const plans = new Map([["fa", makePlan(a, [own, joined])]])
    const first = nextJob([a], state({ plans }))
    expect(first).toEqual({ kind: "text", sha: "sa" })
    expect(nextJob([a], state({ plans, texts: new Set(["sa"]) }))).toEqual({ kind: "text", sha: "sj" })
    expect(nextJob([a], state({ plans, texts: new Set(["sa", "sj"]) }))).toBeNull()
  })

  it("never reads a PDF twice", () => {
    const plans = new Map([["fa", makePlan(a, [own])]])
    expect(nextJob([a], state({ plans, texts: new Set(["sa"]) }))).toBeNull()
  })

  it("reads a PDF that two files share only once", () => {
    const twin = { id: "fc", sha256: "sa", pageCount: 1 }
    const plans = new Map([
      ["fa", makePlan(a, [own])],
      ["fc", makePlan(twin, [own])],
    ])
    expect(nextJob([a, twin], state({ plans, texts: new Set(["sa"]) }))).toBeNull()
  })

  it("skips a file whose PDF is not on this device and goes on to the next", () => {
    const job = nextJob([a, b], state({ bytes: (sha) => sha !== "sa" }))
    expect(job).toEqual({ kind: "plan", file: b })
  })

  it("skips a joined PDF that is not on this device", () => {
    const plans = new Map([["fa", makePlan(a, [own, joined])]])
    expect(nextJob([a], state({ plans, texts: new Set(["sa"]), bytes: (sha) => sha !== "sj" }))).toBeNull()
  })

  it("reads the plan again when the file has another PDF or a stale plan", () => {
    const plans = new Map([["fa", makePlan(a, [own])]])
    expect(nextJob([{ ...a, sha256: "new" }], state({ plans, texts: new Set(["sa"]) }))).toEqual({ kind: "plan", file: { ...a, sha256: "new" } })
    expect(nextJob([a], state({ plans, texts: new Set(["sa"]), stale: new Set(["fa"]) }))).toEqual({ kind: "plan", file: a })
  })

  it("does not try a failed job again", () => {
    const failed = new Set<string>([failKey({ kind: "plan", file: a })])
    // The plan of "a" failed, so the next job is its own text and not its plan again.
    expect(nextJob([a, b], state({ failed }))).toEqual({ kind: "text", sha: "sa" })
    const plans = new Map([["fa", makePlan(a, [own])]])
    const textFailed = new Set<string>([failKey({ kind: "text", sha: "sa" })])
    expect(nextJob([a], state({ plans, failed: textFailed }))).toBeNull()
  })

  it("reads the own PDF of a file whose plan failed", () => {
    const failed = new Set<string>([failKey({ kind: "plan", file: a })])
    expect(nextJob([a], state({ failed }))).toEqual({ kind: "text", sha: "sa" })
  })

  it("gives null for no files", () => {
    expect(nextJob([], state())).toBeNull()
  })

  it("names a failed job by kind and id", () => {
    const plan: Job = { kind: "plan", file: a }
    const text: Job = { kind: "text", sha: "sa" }
    expect(failKey(plan)).not.toBe(failKey(text))
  })
})

describe("progress", () => {
  it("counts the files that this device can read, the files done and the files that wait", () => {
    const plans = new Map([["fa", makePlan(a, [own])]])
    const c = { id: "fc", sha256: "sc", pageCount: 1 }
    const result = progress([a, b, c], state({ plans, texts: new Set(["sa"]), bytes: (sha) => sha !== "sc" }))
    expect(result).toEqual({ total: 2, done: 1, missing: 1 })
  })

  it("counts a file with a failed read as done", () => {
    const failed = new Set<string>([failKey({ kind: "plan", file: a }), failKey({ kind: "text", sha: "sa" })])
    expect(progress([a], state({ failed }))).toEqual({ total: 1, done: 1, missing: 0 })
  })

  it("is empty for no files", () => {
    expect(progress([], state())).toEqual({ total: 0, done: 0, missing: 0 })
  })
})
