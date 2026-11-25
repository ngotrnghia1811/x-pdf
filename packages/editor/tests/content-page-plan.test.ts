import { describe, expect, it } from "vitest"
import type { PageEntry } from "../src/pages/page-model"
import { makePlan, planFits, planOf, planShas, readPlan, samePlan } from "../src/content-search/page-plan"

function entry(id: string, source: PageEntry["source"]): PageEntry {
  return { id, inkKey: `page-${id}`, source, width: 600, height: 800, rotation: 0, orderKey: id, bookmarked: false }
}

const own = (n: number): PageEntry => entry(`own${n}`, { kind: "own", n })
const joined = (sha: string, n: number): PageEntry => entry(`j${sha}${n}`, { kind: "joined", sha256: sha, n })
const blank = (): PageEntry => entry("blank", { kind: "template", template: "blank" })
const file = { id: "f1", sha256: "own-sha", pageCount: 3 }

describe("page plan", () => {
  it("names the PDF and the page of each visible page, in view order", () => {
    const plan = planOf([own(1), own(2), own(3)], "own-sha")
    expect(plan).toEqual([
      { view: 1, sha: "own-sha", page: 1 },
      { view: 2, sha: "own-sha", page: 2 },
      { view: 3, sha: "own-sha", page: 3 },
    ])
  })

  it("skips a deleted page, because the list does not hold it, and keeps the view numbers", () => {
    // Page 2 was deleted: the view has pages 1 and 3 as its pages 1 and 2.
    const plan = planOf([own(1), own(3)], "own-sha")
    expect(plan.map((page) => [page.view, page.page])).toEqual([
      [1, 1],
      [2, 3],
    ])
  })

  it("skips a blank, lined or grid page but still counts it in the view", () => {
    const plan = planOf([own(1), blank(), own(2)], "own-sha")
    expect(plan.map((page) => [page.view, page.page])).toEqual([
      [1, 1],
      [3, 2],
    ])
  })

  it("reads a joined page from the PDF that it came from", () => {
    const plan = planOf([own(1), joined("other", 4)], "own-sha")
    expect(plan[1]).toEqual({ view: 2, sha: "other", page: 4 })
  })

  it("lists each PDF once with the own PDF first", () => {
    const plan = makePlan(file, [joined("b", 1), own(1), joined("b", 2), joined("a", 1)])
    expect(planShas(plan)).toEqual(["own-sha", "b", "a"])
  })

  it("fits the file only for the same id, PDF and page count", () => {
    const plan = makePlan(file, [own(1)])
    expect(planFits(plan, file)).toBe(true)
    expect(planFits(undefined, file)).toBe(false)
    expect(planFits(plan, { ...file, sha256: "new" })).toBe(false)
    expect(planFits(plan, { ...file, pageCount: 4 })).toBe(false)
    expect(planFits(plan, { ...file, id: "f2" })).toBe(false)
  })

  it("tells a changed plan from the same plan", () => {
    const a = makePlan(file, [own(1), own(2)])
    expect(samePlan(a, makePlan(file, [own(1), own(2)]))).toBe(true)
    expect(samePlan(a, makePlan(file, [own(1)]))).toBe(false)
    expect(samePlan(a, makePlan(file, [own(2), own(1)]))).toBe(false)
  })

  it("reads a plan that was stored and refuses a bad value", () => {
    const plan = makePlan(file, [own(1), joined("b", 2)])
    expect(readPlan(JSON.parse(JSON.stringify(plan)))).toEqual(plan)
    expect(readPlan(null)).toBeNull()
    expect(readPlan({ fileId: "f", sha: "s", pageCount: 1, pages: [{ view: "1", sha: "s", page: 1 }] })).toBeNull()
    expect(readPlan({ fileId: "f", sha: "s", pageCount: 1.5, pages: [] })).toBeNull()
    expect(readPlan({ fileId: "f", sha: "s", pageCount: 1, pages: [null] })).toBeNull()
  })
})
