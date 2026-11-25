import { describe, expect, it } from "vitest"
import {
  CUSTOM_SORT,
  DEFAULT_SORT,
  fileDate,
  folderDates,
  parseSortChoice,
  sortFiles,
  sortGroups,
  type FolderDate,
  type SortChoice,
  type SortableFile,
} from "../src/library/list-sort"

function file(id: string, name: string, addedAt: number, changedAt: number | null = null, notebook: string | null = null, order: string | null = null): SortableFile {
  return { id, name, addedAt, changedAt, notebook, order }
}

function group(id: string, name: string, order: string | null = null): { id: string; name: string; order: string | null } {
  return { id, name, order }
}

const choice = (kind: SortChoice["kind"], reverse = false): SortChoice => ({ kind, reverse })
const names = (rows: readonly { name: string }[]): string[] => rows.map((row) => row.name)

describe("parseSortChoice (unit 4.13)", () => {
  it("gives Name for no saved value", () => {
    expect(parseSortChoice(null)).toEqual(DEFAULT_SORT)
    expect(parseSortChoice(undefined)).toEqual(DEFAULT_SORT)
    expect(parseSortChoice("changed")).toEqual(DEFAULT_SORT)
    expect(parseSortChoice(7)).toEqual(DEFAULT_SORT)
  })

  it("keeps each kind and the reverse flag", () => {
    for (const kind of ["name", "changed", "added", "type"] as const) {
      expect(parseSortChoice({ kind, reverse: true })).toEqual({ kind, reverse: true })
      expect(parseSortChoice({ kind, reverse: false })).toEqual({ kind, reverse: false })
    }
  })

  it("drops a kind that does not exist and a reverse flag that is not true", () => {
    expect(parseSortChoice({ kind: "size", reverse: true })).toEqual(DEFAULT_SORT)
    expect(parseSortChoice({ kind: "added", reverse: "yes" })).toEqual({ kind: "added", reverse: false })
  })

  it("gives Custom no reverse", () => {
    expect(parseSortChoice({ kind: "custom", reverse: true })).toEqual(CUSTOM_SORT)
  })
})

describe("sortFiles (unit 4.13)", () => {
  const rows = [
    file("1", "banana", 300, 900),
    file("2", "Apple", 100, null),
    file("3", "cherry", 200, 400, "lined"),
    file("4", "Date", 500, null, "blank"),
    file("5", "elder", 400, 100),
  ]

  it("sorts by name, A to Z and Z to A", () => {
    expect(names(sortFiles(rows, choice("name")))).toEqual(["Apple", "banana", "cherry", "Date", "elder"])
    expect(names(sortFiles(rows, choice("name", true)))).toEqual(["elder", "Date", "cherry", "banana", "Apple"])
  })

  it("sorts by date changed, newest first, with the date added for a PDF with no change", () => {
    // The dates are banana 900, Apple 100, cherry 400, Date 500, elder 100.
    expect(names(sortFiles(rows, choice("changed")))).toEqual(["banana", "Date", "cherry", "Apple", "elder"])
    expect(names(sortFiles(rows, choice("changed", true)))).toEqual(["Apple", "elder", "cherry", "Date", "banana"])
  })

  it("sorts by date added, newest first", () => {
    expect(names(sortFiles(rows, choice("added")))).toEqual(["Date", "elder", "banana", "cherry", "Apple"])
    expect(names(sortFiles(rows, choice("added", true)))).toEqual(["Apple", "cherry", "banana", "elder", "Date"])
  })

  it("puts the notebooks first in Type, each kind by name", () => {
    expect(names(sortFiles(rows, choice("type")))).toEqual(["cherry", "Date", "Apple", "banana", "elder"])
  })

  it("puts the PDFs before the notebooks in Type reversed, each kind still by name", () => {
    expect(names(sortFiles(rows, choice("type", true)))).toEqual(["Apple", "banana", "elder", "cherry", "Date"])
  })

  it("breaks a tie of two dates by name, also reversed", () => {
    const tied = [file("a", "Zed", 10), file("b", "Abe", 10), file("c", "Mid", 10)]
    expect(names(sortFiles(tied, choice("added")))).toEqual(["Abe", "Mid", "Zed"])
    expect(names(sortFiles(tied, choice("added", true)))).toEqual(["Abe", "Mid", "Zed"])
  })

  it("breaks a tie of two equal names by id", () => {
    const same = [file("b", "Same", 1), file("a", "Same", 2)]
    expect(sortFiles(same, choice("name")).map((row) => row.id)).toEqual(["a", "b"])
    expect(sortFiles(same, choice("name", true)).map((row) => row.id)).toEqual(["a", "b"])
  })

  it("shows the manual order in Custom, keyed rows first", () => {
    const keyed = [file("1", "banana", 1, null, null, "b"), file("2", "Apple", 2, null, null, "a"), file("3", "cherry", 3), file("4", "Aaa", 4)]
    expect(names(sortFiles(keyed, choice("custom")))).toEqual(["Apple", "banana", "Aaa", "cherry"])
  })

  it("does not change the list that it gets", () => {
    const copy = rows.map((row) => row.id)
    sortFiles(rows, choice("changed"))
    expect(rows.map((row) => row.id)).toEqual(copy)
  })

  it("sorts numbers inside names like Finder", () => {
    const numbered = [file("1", "Page 10", 1), file("2", "Page 2", 2), file("3", "Page 1", 3)]
    expect(names(sortFiles(numbered, choice("name")))).toEqual(["Page 1", "Page 2", "Page 10"])
  })
})

describe("fileDate (unit 4.13)", () => {
  it("reads the change date or falls back to the added date", () => {
    expect(fileDate({ addedAt: 5, changedAt: 9 }, "changed")).toBe(9)
    expect(fileDate({ addedAt: 5, changedAt: null }, "changed")).toBe(5)
    expect(fileDate({ addedAt: 5, changedAt: 9 }, "added")).toBe(5)
  })
})

describe("folderDates (unit 4.13)", () => {
  // top: A (a1 holds files, a2 inside a1), B (empty), C (has only a Trash file)
  const parents = new Map<string, string | null>([
    ["A", null],
    ["a1", "A"],
    ["a2", "a1"],
    ["B", null],
    ["C", null],
  ])

  it("gives a folder the newest date of the PDFs inside it at any depth", () => {
    const dates = folderDates(parents, [
      { groupId: "a2", addedAt: 10, changedAt: 50, trashedAt: null },
      { groupId: "a1", addedAt: 20, changedAt: null, trashedAt: null },
    ])
    expect(dates.get("a2")).toEqual({ changed: 50, added: 10 })
    expect(dates.get("a1")).toEqual({ changed: 50, added: 20 })
    expect(dates.get("A")).toEqual({ changed: 50, added: 20 })
  })

  it("gives an empty folder no date", () => {
    const dates = folderDates(parents, [{ groupId: "a1", addedAt: 1, changedAt: null, trashedAt: null }])
    expect(dates.has("B")).toBe(false)
  })

  it("ignores a PDF in the Trash and a PDF at the top level", () => {
    const dates = folderDates(parents, [
      { groupId: "C", addedAt: 99, changedAt: 99, trashedAt: 100 },
      { groupId: null, addedAt: 99, changedAt: 99, trashedAt: null },
    ])
    expect(dates.size).toBe(0)
  })

  it("ends on a parent cycle", () => {
    const cycle = new Map<string, string | null>([
      ["x", "y"],
      ["y", "x"],
    ])
    const dates = folderDates(cycle, [{ groupId: "x", addedAt: 4, changedAt: null, trashedAt: null }])
    expect(dates.get("x")).toEqual({ changed: 4, added: 4 })
    expect(dates.get("y")).toEqual({ changed: 4, added: 4 })
  })

  it("ignores a PDF whose group does not exist", () => {
    expect(folderDates(parents, [{ groupId: "gone", addedAt: 1, changedAt: 1, trashedAt: null }]).size).toBe(0)
  })
})

describe("sortGroups (unit 4.13)", () => {
  const groups = [group("1", "Bravo"), group("2", "alpha"), group("3", "Empty"), group("4", "Charlie"), group("5", "Aaa-empty")]
  const dates = new Map<string, FolderDate>([
    ["1", { changed: 300, added: 10 }],
    ["2", { changed: 100, added: 30 }],
    ["4", { changed: 200, added: 20 }],
  ])

  it("sorts by name, A to Z and Z to A", () => {
    expect(names(sortGroups(groups, choice("name"), dates))).toEqual(["Aaa-empty", "alpha", "Bravo", "Charlie", "Empty"])
    expect(names(sortGroups(groups, choice("name", true), dates))).toEqual(["Empty", "Charlie", "Bravo", "alpha", "Aaa-empty"])
  })

  it("sorts by the newest change inside, with the empty folders last by name", () => {
    expect(names(sortGroups(groups, choice("changed"), dates))).toEqual(["Bravo", "Charlie", "alpha", "Aaa-empty", "Empty"])
  })

  it("reverses the dates but keeps the empty folders last", () => {
    expect(names(sortGroups(groups, choice("changed", true), dates))).toEqual(["alpha", "Charlie", "Bravo", "Aaa-empty", "Empty"])
  })

  it("sorts by the newest added date inside", () => {
    expect(names(sortGroups(groups, choice("added"), dates))).toEqual(["alpha", "Charlie", "Bravo", "Aaa-empty", "Empty"])
    expect(names(sortGroups(groups, choice("added", true), dates))).toEqual(["Bravo", "Charlie", "alpha", "Aaa-empty", "Empty"])
  })

  it("breaks a tie of two folder dates by name", () => {
    const tied = new Map<string, FolderDate>([
      ["1", { changed: 5, added: 5 }],
      ["2", { changed: 5, added: 5 }],
    ])
    expect(names(sortGroups([group("1", "Bravo"), group("2", "alpha")], choice("changed"), tied))).toEqual(["alpha", "Bravo"])
  })

  it("keeps the folders A to Z in Type, also reversed", () => {
    expect(names(sortGroups(groups, choice("type"), dates))).toEqual(["Aaa-empty", "alpha", "Bravo", "Charlie", "Empty"])
    expect(names(sortGroups(groups, choice("type", true), dates))).toEqual(["Aaa-empty", "alpha", "Bravo", "Charlie", "Empty"])
  })

  it("shows the manual order in Custom", () => {
    const keyed = [group("1", "Bravo", "b"), group("2", "alpha", "c"), group("3", "Zed"), group("4", "Charlie", "a")]
    expect(names(sortGroups(keyed, choice("custom"), dates))).toEqual(["Charlie", "Bravo", "alpha", "Zed"])
  })
})
