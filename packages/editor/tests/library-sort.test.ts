import { describe, expect, it } from "vitest"
import * as Y from "yjs"
import { adoptKeys } from "../src/library/level-order"
import { Library } from "../src/library/library-model"
import { CUSTOM_SORT, type SortChoice } from "../src/library/list-sort"

function newLibrary(): Library {
  return new Library(new Y.Doc())
}

function must<T>(result: { ok: true; value: T } | { ok: false; reason: string }): T {
  if (!result.ok) throw new Error(result.reason)
  return result.value
}

const sample = { sha256: "aa", size: 10, pageCount: 2 }
const choice = (kind: SortChoice["kind"], reverse = false): SortChoice => ({ kind, reverse })
const names = (rows: readonly { name: string }[]): string[] => rows.map((row) => row.name)

// Top level: groups Alpha (old files), Bravo (new file inside Sub), Charlie (empty). PDFs: Zed, a notebook.
function build(): { lib: Library; ids: Record<string, string> } {
  const lib = newLibrary()
  const alpha = must(lib.createGroup("Alpha", null))
  const bravo = must(lib.createGroup("Bravo", null))
  const charlie = must(lib.createGroup("Charlie", null))
  const sub = must(lib.createGroup("Sub", bravo))
  const a1 = lib.addFile({ name: "a-old", ...sample, groupId: alpha }, 1000)
  const b1 = lib.addFile({ name: "b-deep", ...sample, groupId: sub }, 3000)
  const zed = lib.addFile({ name: "Zed", ...sample, groupId: null }, 2000)
  const book = lib.addFile({ name: "Book", ...sample, groupId: null, notebook: "lined" }, 500)
  lib.markChanged(a1, 9000)
  return { lib, ids: { alpha, bravo, charlie, sub, a1, b1, zed, book } }
}

describe("library tree with a sort choice (unit 4.13)", () => {
  it("shows the manual order for no choice, the name order when nobody moved a row", () => {
    const { lib } = build()
    expect(names(lib.tree().groups)).toEqual(["Alpha", "Bravo", "Charlie"])
    expect(names(lib.tree().files)).toEqual(["Book", "Zed"])
    expect(names(lib.tree(CUSTOM_SORT).files)).toEqual(["Book", "Zed"])
  })

  it("sorts every level by name and reverse name", () => {
    const { lib } = build()
    expect(names(lib.tree(choice("name", true)).groups)).toEqual(["Charlie", "Bravo", "Alpha"])
    expect(names(lib.tree(choice("name", true)).files)).toEqual(["Zed", "Book"])
  })

  it("sorts the folders by the newest change inside at any depth, empty folders last", () => {
    const { lib } = build()
    // Alpha has a-old changed at 9000. Bravo has b-deep added at 3000, two levels down. Charlie is empty.
    expect(names(lib.tree(choice("changed")).groups)).toEqual(["Alpha", "Bravo", "Charlie"])
    expect(names(lib.tree(choice("changed", true)).groups)).toEqual(["Bravo", "Alpha", "Charlie"])
  })

  it("sorts the folders by the newest added date inside", () => {
    const { lib } = build()
    // Alpha added 1000, Bravo added 3000 (inside Sub), Charlie has none.
    expect(names(lib.tree(choice("added")).groups)).toEqual(["Bravo", "Alpha", "Charlie"])
    expect(names(lib.tree(choice("added", true)).groups)).toEqual(["Alpha", "Bravo", "Charlie"])
  })

  it("sorts the PDFs by date and by type, with the notebook first", () => {
    const { lib } = build()
    expect(names(lib.tree(choice("added")).files)).toEqual(["Zed", "Book"])
    expect(names(lib.tree(choice("type")).files)).toEqual(["Book", "Zed"])
    expect(names(lib.tree(choice("type", true)).files)).toEqual(["Zed", "Book"])
  })

  it("sorts the groups inside a group too", () => {
    const { lib, ids } = build()
    const other = must(lib.createGroup("Another", ids["bravo"] as string))
    lib.addFile({ name: "later", ...sample, groupId: other }, 9999)
    const bravo = lib.tree(choice("added")).groups.find((group) => group.name === "Bravo")
    expect(names(bravo?.groups ?? [])).toEqual(["Another", "Sub"])
    const reversed = lib.tree(choice("added", true)).groups.find((group) => group.name === "Bravo")
    expect(names(reversed?.groups ?? [])).toEqual(["Sub", "Another"])
  })

  it("ignores a PDF in the Trash for the date of a folder", () => {
    const { lib, ids } = build()
    must(lib.trashFile(ids["b1"] as string))
    // Bravo holds no PDF now, so it has no date and goes last, after Charlie by name.
    expect(names(lib.tree(choice("added")).groups)).toEqual(["Alpha", "Bravo", "Charlie"])
  })

  it("keeps the stored keys and ignores them in Name", () => {
    const { lib, ids } = build()
    must(lib.placeItem("group", ids["charlie"] as string, null, ids["alpha"] as string))
    expect(names(lib.tree().groups)).toEqual(["Charlie", "Alpha", "Bravo"])
    expect(names(lib.tree(choice("name")).groups)).toEqual(["Alpha", "Bravo", "Charlie"])
    expect(names(lib.tree(choice("custom")).groups)).toEqual(["Charlie", "Alpha", "Bravo"])
  })
})

describe("placeItem and canPlace with a sort choice (unit 4.13)", () => {
  it("makes the manual order equal to the shown Date order, with the dropped row at its new place", () => {
    const { lib, ids } = build()
    // Date added shows Bravo, Alpha, Charlie. Drop Charlie before Alpha.
    const shown = choice("added")
    expect(lib.canPlace("group", ids["charlie"] as string, null, ids["alpha"] as string, shown)).toBe(true)
    must(lib.placeItem("group", ids["charlie"] as string, null, ids["alpha"] as string, shown))
    expect(names(lib.tree(CUSTOM_SORT).groups)).toEqual(["Bravo", "Charlie", "Alpha"])
  })

  it("takes the shown order of the other list in the same level as well", () => {
    const { lib, ids } = build()
    // Type reversed shows the PDFs Zed, Book. A group drop in this level keeps that order for the PDFs.
    must(lib.placeItem("group", ids["charlie"] as string, null, ids["alpha"] as string, choice("type", true)))
    expect(names(lib.tree(CUSTOM_SORT).files)).toEqual(["Zed", "Book"])
  })

  it("does not write keys for the other list in Custom", () => {
    const { lib, ids } = build()
    must(lib.placeItem("group", ids["charlie"] as string, null, ids["alpha"] as string, CUSTOM_SORT))
    expect(lib.file(ids["zed"] as string)?.order).toBeNull()
    expect(lib.file(ids["book"] as string)?.order).toBeNull()
  })

  it("refuses a place that keeps the shown order", () => {
    const { lib, ids } = build()
    // Name reversed shows Zed, Book. Book is last. A drop of Zed before Book keeps the place.
    const shown = choice("name", true)
    expect(lib.canPlace("file", ids["zed"] as string, null, ids["book"] as string, shown)).toBe(false)
    expect(lib.canPlace("file", ids["zed"] as string, null, null, shown)).toBe(true)
    // In Name the same drop moves the row: Book is first and Zed is last.
    expect(lib.canPlace("file", ids["zed"] as string, null, ids["book"] as string, choice("name"))).toBe(true)
  })

  it("moves a PDF into another group at a place of the shown order", () => {
    const { lib, ids } = build()
    const extra = lib.addFile({ name: "extra", ...sample, groupId: ids["alpha"] as string }, 100)
    must(lib.placeItem("file", ids["zed"] as string, ids["alpha"] as string, extra, choice("added")))
    const alpha = lib.tree(CUSTOM_SORT).groups.find((group) => group.name === "Alpha")
    // Date added shows Zed (2000), a-old (1000), extra (100). Zed goes before extra, so a-old stays first.
    expect(names(alpha?.files ?? [])).toEqual(["a-old", "Zed", "extra"])
  })

  it("writes nothing for a refused move and keeps every row once", () => {
    const { lib, ids } = build()
    // A PDF with the same name in the target group refuses the move.
    lib.addFile({ name: "Zed", ...sample, groupId: ids["alpha"] as string }, 5)
    const result = lib.placeItem("file", ids["zed"] as string, ids["alpha"] as string, null, choice("added"))
    expect(result.ok).toBe(false)
    expect(lib.file(ids["zed"] as string)?.order).toBeNull()
    expect(names(lib.tree().files)).toEqual(["Book", "Zed"])
  })

  it("keeps two devices that drop in different kinds at once without a lost or a double row", () => {
    const a = new Y.Doc()
    const lib = new Library(a)
    const x = must(lib.createGroup("X", null))
    const y = must(lib.createGroup("Y", null))
    const z = must(lib.createGroup("Z", null))
    const b = new Y.Doc()
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a))
    const other = new Library(b)
    must(lib.placeItem("group", z, null, x, choice("name")))
    must(other.placeItem("group", y, null, null, choice("added")))
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a, Y.encodeStateVector(b)))
    Y.applyUpdate(a, Y.encodeStateAsUpdate(b, Y.encodeStateVector(a)))
    const first = lib.tree(CUSTOM_SORT).groups.map((group) => group.id)
    const second = other.tree(CUSTOM_SORT).groups.map((group) => group.id)
    expect(first).toEqual(second)
    expect([...first].sort()).toEqual([x, y, z].sort())
  })
})

describe("adoptKeys (unit 4.13)", () => {
  it("gives rising keys in the shown order", () => {
    const keys = adoptKeys([
      { id: "c", name: "c", order: null },
      { id: "a", name: "a", order: null },
      { id: "b", name: "b", order: null },
    ])
    const sorted = [...keys.entries()].sort((p, q) => (p[1] < q[1] ? -1 : 1)).map(([id]) => id)
    expect(sorted).toEqual(["c", "a", "b"])
  })

  it("writes nothing when the keys already rise", () => {
    expect(
      adoptKeys([
        { id: "a", name: "a", order: "a" },
        { id: "b", name: "b", order: "b" },
      ]).size,
    ).toBe(0)
  })

  it("writes nothing for an empty level", () => {
    expect(adoptKeys([]).size).toBe(0)
  })
})
