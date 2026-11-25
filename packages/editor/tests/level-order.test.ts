import { describe, expect, it } from "vitest"
import { nextRowId, placeKeys, sortLevel, type Orderable } from "../src/library/level-order"

function row(id: string, name: string, order: string | null = null): Orderable {
  return { id, name, order }
}

function ids(rows: readonly Orderable[]): string[] {
  return rows.map((item) => item.id)
}

// Apply the keys of placeKeys to the rows, like the library does, and sort.
function apply(shown: Orderable[], keys: Map<string, string>): Orderable[] {
  return sortLevel(shown.map((item) => (keys.has(item.id) ? { ...item, order: keys.get(item.id) as string } : item)))
}

describe("level order", () => {
  it("keeps the name order when no row has a key", () => {
    const rows = [row("c", "10 notes"), row("a", "9 notes"), row("b", "Alpha")]
    expect(ids(sortLevel(rows))).toEqual(["a", "c", "b"])
  })

  it("puts keyed rows first in key order, then the rows with no key by name", () => {
    const rows = [row("a", "Alpha"), row("b", "Beta", "V"), row("c", "Gamma", "A"), row("d", "Delta")]
    expect(ids(sortLevel(rows))).toEqual(["c", "b", "a", "d"])
  })

  it("breaks a tie of two equal keys by id, the same on every device", () => {
    const one = [row("x2", "Two", "V"), row("x1", "One", "V")]
    const two = [row("x1", "One", "V"), row("x2", "Two", "V")]
    expect(ids(sortLevel(one))).toEqual(["x1", "x2"])
    expect(ids(sortLevel(two))).toEqual(["x1", "x2"])
  })

  it("refuses an unknown sort mode", () => {
    expect(() => sortLevel([row("a", "A")], "date" as never)).toThrow()
  })

  it("keys every row at the first move and keeps the shown order for the rows that stay", () => {
    const shown = [row("a", "A"), row("b", "B"), row("c", "C"), row("d", "D")]
    const moved = apply(shown, placeKeys(shown, "d", "b"))
    expect(ids(moved)).toEqual(["a", "d", "b", "c"])
    expect(moved.every((item) => item.order !== null)).toBe(true)
  })

  it("writes one key when the keys already rise", () => {
    const plain = [row("a", "A"), row("b", "B"), row("c", "C")]
    const first = apply(plain, placeKeys(plain, "c", "a"))
    expect(ids(first)).toEqual(["c", "a", "b"])
    const keys = placeKeys(first, "b", "c")
    expect(keys.size).toBe(1)
    expect(ids(apply(first, keys))).toEqual(["b", "c", "a"])
  })

  it("keeps every key short after many moves to the same place", () => {
    // WHY: a key over 64 digits is refused by the reader, so the row would fall to the end.
    let shown = sortLevel([row("a", "A"), row("b", "B"), row("c", "C")])
    shown = apply(shown, placeKeys(shown, "c", "a"))
    for (let n = 0; n < 400; n++) {
      const moving = n % 2 === 0 ? "b" : "c"
      shown = apply(shown, placeKeys(shown, moving, ids(shown)[0] as string))
      expect(ids(shown)[0]).toBe(moving)
      expect(Math.max(...shown.map((item) => (item.order as string).length))).toBeLessThanOrEqual(24)
    }
  })

  it("puts a row at the end when the row before is null or unknown", () => {
    const shown = [row("a", "A"), row("b", "B"), row("c", "C")]
    expect(ids(apply(shown, placeKeys(shown, "a", null)))).toEqual(["b", "c", "a"])
    expect(ids(apply(shown, placeKeys(shown, "a", "zzz")))).toEqual(["b", "c", "a"])
  })

  it("puts a new row with no key at the end of a level that has keys", () => {
    const first = apply([row("a", "A"), row("b", "B")], placeKeys([row("a", "A"), row("b", "B")], "b", "a"))
    const withNew = sortLevel([...first, row("n", "Aardvark")])
    expect(ids(withNew)).toEqual(["b", "a", "n"])
  })

  it("keys the rows again when two keys clash, and the moved row lands at its place", () => {
    const shown = sortLevel([row("a", "A", "V"), row("b", "B", "V"), row("c", "C", "W")])
    const moved = apply(shown, placeKeys(shown, "c", "a"))
    expect(ids(moved)).toEqual(["c", "a", "b"])
    expect(new Set(moved.map((item) => item.order)).size).toBe(3)
  })

  it("finds the row after a row", () => {
    const shown = [row("a", "A"), row("b", "B")]
    expect(nextRowId(shown, "a")).toBe("b")
    expect(nextRowId(shown, "b")).toBeNull()
    expect(nextRowId(shown, "zzz")).toBeNull()
  })
})
