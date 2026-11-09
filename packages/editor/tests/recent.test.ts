import { describe, expect, it } from "vitest"
import { RECENT_MAX, openedRecent, parseRecent, removedRecent, shownRecent } from "../src/list/recent"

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

  it("keeps the order and drops a trashed PDF and a missing id", () => {
    expect(shownRecent(["c", "b", "gone", "a"], lookup).map((file) => file.id)).toEqual(["c", "a"])
  })

  it("shows a PDF again after a restore, while it is still in the list", () => {
    const list = ["c", "b", "a"]
    expect(shownRecent(list, lookup).map((file) => file.id)).toEqual(["c", "a"])
    library.set("b", { id: "b", trashedAt: null })
    expect(shownRecent(list, lookup).map((file) => file.id)).toEqual(["c", "b", "a"])
  })

  it("gives an empty list for an empty list", () => {
    expect(shownRecent([], lookup)).toEqual([])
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
