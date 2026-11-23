import { describe, expect, it } from "vitest"
import { RECENT_MAX, openedRecent, parseRecent, recentDiagramId, recentDiagramKey, recentExists, removedRecent, shownRecent } from "../src/list/recent"

// Unit 4.1: the Recent part of the file list (Q-A 18.4).

const everything = (): boolean => true
const ids = (n: number): string[] => Array.from({ length: n }, (_, i) => `f${i + 1}`)

describe("openedRecent", () => {
  it("puts a new id at the top", () => {
    expect(openedRecent(["b", "a"], "c", everything)).toEqual(["c", "b", "a"])
    expect(openedRecent([], "a", everything)).toEqual(["a"])
  })

  it("moves an id that is in the list to the top, with no duplicate", () => {
    expect(openedRecent(["c", "b", "a"], "a", everything)).toEqual(["a", "c", "b"])
    expect(openedRecent(["c", "b", "a"], "c", everything)).toEqual(["c", "b", "a"])
  })

  it("keeps the last 8 and drops the oldest", () => {
    expect(RECENT_MAX).toBe(8)
    const full = ids(8)
    const next = openedRecent(full, "new", everything)
    expect(next).toHaveLength(8)
    expect(next[0]).toBe("new")
    expect(next).not.toContain("f8")
    expect(openedRecent(full, "f8", everything)).toEqual(["f8", ...ids(7)])
  })

  it("drops an id whose entry is gone, and keeps one that exists", () => {
    const exists = (id: string): boolean => id !== "gone"
    expect(openedRecent(["gone", "kept"], "new", exists)).toEqual(["new", "kept"])
  })

  it("does not change the list that it gets", () => {
    const list = ["a", "b"]
    openedRecent(list, "b", everything)
    expect(list).toEqual(["a", "b"])
  })
})

describe("removedRecent", () => {
  it("removes one id and keeps the order of the others", () => {
    expect(removedRecent(["c", "b", "a"], "b")).toEqual(["c", "a"])
  })

  it("does nothing for an id that is not in the list", () => {
    expect(removedRecent(["a"], "z")).toEqual(["a"])
    expect(removedRecent([], "z")).toEqual([])
  })
})

describe("shownRecent", () => {
  const library = new Map([
    ["a", { id: "a", trashedAt: null }],
    ["b", { id: "b", trashedAt: 5 }],
    ["c", { id: "c", trashedAt: null }],
  ])
  const lookup = (id: string): { id: string; trashedAt: number | null } | null => library.get(id) ?? null
  const noDiagram = (): null => null
  const ids = (list: readonly string[]): string[] => shownRecent(list, lookup, noDiagram).map((item) => item.id)

  it("keeps the order and drops a trashed PDF and a missing id", () => {
    expect(ids(["c", "b", "gone", "a"])).toEqual(["c", "a"])
  })

  it("shows a PDF again after a restore, while it is still in the list", () => {
    const list = ["c", "b", "a"]
    expect(ids(list)).toEqual(["c", "a"])
    library.set("b", { id: "b", trashedAt: null })
    expect(ids(list)).toEqual(["c", "b", "a"])
  })

  it("gives an empty list for an empty list", () => {
    expect(shownRecent([], lookup, noDiagram)).toEqual([])
  })

  it("mixes diagrams and PDFs in list order, and hides a diagram that has no entry", () => {
    const diagrams = new Map([["m|/p|s", { key: "m|/p|s" }]])
    const shown = shownRecent([recentDiagramId("gone|/p|x"), recentDiagramId("m|/p|s"), "a"], lookup, (key) => diagrams.get(key) ?? null)
    expect(shown.map((item) => item.kind)).toEqual(["diagram", "file"])
    expect(shown[0]).toMatchObject({ kind: "diagram", id: "diagram:m|/p|s", entry: { key: "m|/p|s" } })
  })

  it("never reads a diagram id as a file id, and never reads a file id as a diagram", () => {
    const seen: string[] = []
    shownRecent(["diagram:k", "a"], (id) => (seen.push(`file ${id}`), lookup(id)), (key) => (seen.push(`diagram ${key}`), null))
    expect(seen).toEqual(["diagram k", "file a"])
  })
})

describe("diagram ids in the list", () => {
  it("builds and reads back an id, and gives null for a PDF id", () => {
    const id = recentDiagramId("Mac|/Users/me/proj|board")
    expect(id).toBe("diagram:Mac|/Users/me/proj|board")
    expect(recentDiagramKey(id)).toBe("Mac|/Users/me/proj|board")
    expect(recentDiagramKey("0a1b2c")).toBeNull()
    expect(recentDiagramKey("diagram:")).toBeNull()
  })

  it("keeps a diagram id through parseRecent", () => {
    expect(parseRecent(["diagram:m|/p|s", "a"])).toEqual(["diagram:m|/p|s", "a"])
  })

  it("puts a diagram on top of the PDFs, and counts it in the cap of 8", () => {
    const full = ids(8)
    const next = openedRecent(full, recentDiagramId("m|/p|s"), everything)
    expect(next).toHaveLength(8)
    expect(next[0]).toBe("diagram:m|/p|s")
    expect(next).not.toContain("f8")
    expect(openedRecent(next, recentDiagramId("m|/p|s"), everything).filter((id) => id === "diagram:m|/p|s")).toHaveLength(1)
  })
})

describe("recentExists", () => {
  const hasFile = (id: string): boolean => id === "a"

  it("asks the library for a PDF id", () => {
    expect(recentExists("a", hasFile, null)).toBe(true)
    expect(recentExists("b", hasFile, null)).toBe(false)
  })

  it("keeps a diagram id while the diagram list is not here yet (data of the user first)", () => {
    expect(recentExists("diagram:k", hasFile, { listed: false, has: () => false })).toBe(true)
    expect(recentExists("diagram:k", hasFile, null)).toBe(true)
  })

  it("drops a diagram id only when the list is here and the diagram is gone", () => {
    expect(recentExists("diagram:k", hasFile, { listed: true, has: () => false })).toBe(false)
    expect(recentExists("diagram:k", hasFile, { listed: true, has: (key) => key === "k" })).toBe(true)
  })

  it("opening a PDF keeps a diagram id before the list is here, and drops a gone one after", () => {
    const before = openedRecent(["diagram:k"], "a", (id) => recentExists(id, hasFile, { listed: false, has: () => false }))
    expect(before).toEqual(["a", "diagram:k"])
    const after = openedRecent(["diagram:k"], "a", (id) => recentExists(id, hasFile, { listed: true, has: () => false }))
    expect(after).toEqual(["a"])
  })
})

describe("parseRecent", () => {
  it("reads a saved list", () => {
    expect(parseRecent(["a", "b"])).toEqual(["a", "b"])
  })

  it("gives an empty list for a broken value", () => {
    for (const bad of [null, undefined, "a,b", 7, true, { 0: "a" }, "{broken"]) expect(parseRecent(bad)).toEqual([])
  })

  it("drops entries that are not names, and duplicates", () => {
    expect(parseRecent(["a", 3, null, "", "a", "b", { id: "c" }])).toEqual(["a", "b"])
  })

  it("cuts a long list to 8", () => {
    expect(parseRecent(ids(20))).toEqual(ids(8))
  })
})
