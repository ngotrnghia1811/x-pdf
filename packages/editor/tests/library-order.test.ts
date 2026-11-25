import { describe, expect, it } from "vitest"
import * as Y from "yjs"
import { Library } from "../src/library/library-model"

function newLibrary(): Library {
  return new Library(new Y.Doc())
}

function must<T>(result: { ok: true; value: T } | { ok: false; reason: string }): T {
  if (!result.ok) throw new Error(result.reason)
  return result.value
}

const sample = { sha256: "aa", size: 10, pageCount: 2 }

function topNames(lib: Library): string[] {
  return lib.tree().groups.map((group) => group.name)
}

function fileNames(lib: Library, groupId: string | null = null): string[] {
  const tree = lib.tree()
  if (groupId === null) return tree.files.map((file) => file.name)
  const find = (groups: typeof tree.groups): string[] | null => {
    for (const group of groups) {
      if (group.id === groupId) return group.files.map((file) => file.name)
      const inside = find(group.groups)
      if (inside) return inside
    }
    return null
  }
  return find(tree.groups) ?? []
}

function sync(a: Y.Doc, b: Y.Doc): void {
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a, Y.encodeStateVector(b)))
  Y.applyUpdate(a, Y.encodeStateAsUpdate(b, Y.encodeStateVector(a)))
}

describe("library order (unit 4.13)", () => {
  it("keeps the name order of a level that nobody moved", () => {
    const lib = newLibrary()
    must(lib.createGroup("Charlie", null))
    must(lib.createGroup("Alpha", null))
    must(lib.createGroup("Bravo", null))
    expect(topNames(lib)).toEqual(["Alpha", "Bravo", "Charlie"])
  })

  it("puts a folder between two folders", () => {
    const lib = newLibrary()
    const a = must(lib.createGroup("Alpha", null))
    must(lib.createGroup("Bravo", null))
    const c = must(lib.createGroup("Charlie", null))
    expect(lib.canPlace("group", c, null, a)).toBe(true)
    must(lib.placeItem("group", c, null, a))
    expect(topNames(lib)).toEqual(["Charlie", "Alpha", "Bravo"])
    // The folder on the disk keeps its name: the order writes no name.
    expect(lib.group(c)?.name).toBe("Charlie")
  })

  it("puts a folder at the end with a null place", () => {
    const lib = newLibrary()
    const a = must(lib.createGroup("Alpha", null))
    must(lib.createGroup("Bravo", null))
    must(lib.createGroup("Charlie", null))
    must(lib.placeItem("group", a, null, null))
    expect(topNames(lib)).toEqual(["Bravo", "Charlie", "Alpha"])
  })

  it("puts a PDF between two PDFs and keeps the groups first", () => {
    const lib = newLibrary()
    must(lib.createGroup("Zeta", null))
    const a = lib.addFile({ name: "A", groupId: null, ...sample })
    lib.addFile({ name: "B", groupId: null, ...sample })
    const c = lib.addFile({ name: "C", groupId: null, ...sample })
    must(lib.placeItem("file", c, null, a))
    expect(fileNames(lib)).toEqual(["C", "A", "B"])
    expect(topNames(lib)).toEqual(["Zeta"])
  })

  it("makes no change for a drop at the place where the item is", () => {
    const lib = newLibrary()
    const a = must(lib.createGroup("Alpha", null))
    const b = must(lib.createGroup("Bravo", null))
    const c = must(lib.createGroup("Charlie", null))
    expect(lib.canPlace("group", b, null, b)).toBe(false)
    expect(lib.canPlace("group", b, null, c)).toBe(false)
    expect(lib.canPlace("group", c, null, null)).toBe(false)
    expect(lib.canPlace("group", a, null, b)).toBe(false)
    expect(lib.canPlace("group", a, null, c)).toBe(true)
    expect(lib.canPlace("group", a, null, null)).toBe(true)
  })

  it("moves a PDF into another group by a place and keeps the ink fields", () => {
    const lib = newLibrary()
    const work = must(lib.createGroup("Work", null))
    const x = lib.addFile({ name: "X", groupId: work, ...sample })
    const y = lib.addFile({ name: "Y", groupId: work, ...sample })
    const p = lib.addFile({ name: "P", groupId: null, ...sample })
    expect(lib.canPlace("file", p, work, x)).toBe(true)
    must(lib.placeItem("file", p, work, y))
    expect(fileNames(lib, work)).toEqual(["X", "P", "Y"])
    expect(fileNames(lib)).toEqual([])
    expect(lib.file(p)?.groupId).toBe(work)
  })

  it("moves a group into another group by a place", () => {
    const lib = newLibrary()
    const work = must(lib.createGroup("Work", null))
    const a = must(lib.createGroup("A", work))
    const b = must(lib.createGroup("B", work))
    const loose = must(lib.createGroup("Loose", null))
    must(lib.placeItem("group", loose, work, b))
    const inside = lib.tree().groups.find((group) => group.id === work)?.groups.map((group) => group.name)
    expect(inside).toEqual(["A", "Loose", "B"])
    expect(lib.group(a)?.parentId).toBe(work)
  })

  it("refuses a group inside itself or inside its subgroup", () => {
    const lib = newLibrary()
    const work = must(lib.createGroup("Work", null))
    const year = must(lib.createGroup("2026", work))
    expect(lib.canPlace("group", work, work, null)).toBe(false)
    expect(lib.canPlace("group", work, year, null)).toBe(false)
    expect(lib.placeItem("group", work, year, null).ok).toBe(false)
    expect(lib.group(work)?.parentId).toBeNull()
  })

  it("refuses a place in a group that does not exist, and a missing or trashed item", () => {
    const lib = newLibrary()
    const a = must(lib.createGroup("A", null))
    const file = lib.addFile({ name: "F", groupId: null, ...sample })
    expect(lib.canPlace("group", a, "nope", null)).toBe(false)
    expect(lib.placeItem("group", a, "nope", null).ok).toBe(false)
    expect(lib.canPlace("group", "nope", null, null)).toBe(false)
    expect(lib.placeItem("file", "nope", null, null).ok).toBe(false)
    must(lib.trashFile(file, 5))
    expect(lib.canPlace("file", file, null, null)).toBe(false)
    expect(lib.placeItem("file", file, null, null).ok).toBe(false)
  })

  it("refuses a place when the name is taken in the target group, and changes nothing", () => {
    const lib = newLibrary()
    const work = must(lib.createGroup("Work", null))
    lib.addFile({ name: "Same", groupId: work, ...sample })
    const other = lib.addFile({ name: "Same", groupId: null, ...sample })
    const result = lib.placeItem("file", other, work, null)
    expect(result.ok).toBe(false)
    expect(lib.file(other)?.groupId).toBeNull()
    expect(lib.file(other)?.order).toBeNull()
  })

  it("puts a new item at the end of a level that has an order", () => {
    const lib = newLibrary()
    const a = must(lib.createGroup("Alpha", null))
    must(lib.createGroup("Bravo", null))
    must(lib.placeItem("group", must(lib.createGroup("Charlie", null)), null, a))
    expect(topNames(lib)).toEqual(["Charlie", "Alpha", "Bravo"])
    must(lib.createGroup("Aardvark", null))
    expect(topNames(lib)).toEqual(["Charlie", "Alpha", "Bravo", "Aardvark"])
  })

  it("forgets the key of an item that moved to another group", () => {
    const lib = newLibrary()
    const work = must(lib.createGroup("Work", null))
    const a = must(lib.createGroup("Alpha", null))
    const b = must(lib.createGroup("Bravo", null))
    must(lib.placeItem("group", b, null, a))
    expect(lib.group(b)?.order).not.toBeNull()
    expect(topNames(lib)).toEqual(["Bravo", "Alpha", "Work"])
    // A plain move (a drop in the middle of a folder) leaves the old key in the entry.
    must(lib.moveGroup(b, work))
    // WHY: the key was for the top level. It does not count in the new level.
    expect(lib.group(b)?.order).toBeNull()
    expect(topNames(lib)).toEqual(["Alpha", "Work"])
    expect(new Set(topNames(lib)).size).toBe(2)
  })

  it("puts an item that comes from another group at the end of a level that has an order", () => {
    const lib = newLibrary()
    const work = must(lib.createGroup("Work", null))
    const a = lib.addFile({ name: "A", groupId: work, ...sample })
    const b = lib.addFile({ name: "B", groupId: work, ...sample })
    const c = lib.addFile({ name: "C", groupId: null, ...sample })
    must(lib.placeItem("file", b, work, a))
    expect(fileNames(lib, work)).toEqual(["B", "A"])
    must(lib.moveFile(c, work))
    expect(fileNames(lib, work)).toEqual(["B", "A", "C"])
  })

  it("does not trust a key that was written for another level", () => {
    const doc = new Y.Doc()
    const lib = new Library(doc)
    const work = must(lib.createGroup("Work", null))
    const a = must(lib.createGroup("Alpha", work))
    const b = must(lib.createGroup("Bravo", work))
    ;(lib.groups.get(a) as Y.Map<unknown>).set("order", { in: "somewhere-else", key: "A" })
    ;(lib.groups.get(b) as Y.Map<unknown>).set("order", { in: work, key: "V" })
    expect(lib.group(a)?.order).toBeNull()
    expect(lib.group(b)?.order).toBe("V")
    const inside = lib.tree().groups[0]?.groups.map((group) => group.name)
    expect(inside).toEqual(["Bravo", "Alpha"])
  })

  it("ignores an order value that is not a key", () => {
    const lib = newLibrary()
    const a = must(lib.createGroup("Alpha", null))
    const b = must(lib.createGroup("Bravo", null))
    for (const bad of [5, "text", null, [], { in: "", key: "bad key" }, { in: "", key: 7 }, { in: "", key: "V0" }]) {
      ;(lib.groups.get(b) as Y.Map<unknown>).set("order", bad)
      expect(lib.group(b)?.order).toBeNull()
      expect(topNames(lib)).toEqual(["Alpha", "Bravo"])
    }
    expect(lib.group(a)?.order).toBeNull()
  })

  it("keeps every item after two devices move at the same time", () => {
    const docA = new Y.Doc()
    const docB = new Y.Doc()
    const libA = new Library(docA)
    const ids = ["Alpha", "Bravo", "Charlie", "Delta", "Echo"].map((name) => must(libA.createGroup(name, null)))
    sync(docA, docB)
    const libB = new Library(docB)
    // Offline: A puts Echo first, B puts Delta first. Both rekey the whole level.
    must(libA.placeItem("group", ids[4] as string, null, ids[0] as string))
    must(libB.placeItem("group", ids[3] as string, null, ids[0] as string))
    sync(docA, docB)
    const a = topNames(libA)
    const b = topNames(libB)
    expect(a).toEqual(b)
    expect([...a].sort()).toEqual(["Alpha", "Bravo", "Charlie", "Delta", "Echo"])
    expect(new Set(a).size).toBe(5)
    // The app can still move after the merge.
    must(libA.placeItem("group", ids[1] as string, null, null))
    sync(docA, docB)
    expect(topNames(libA)).toEqual(topNames(libB))
    expect(topNames(libA).at(-1)).toBe("Bravo")
  })

  it("shows one order on both devices when two moves write the same key", () => {
    const docA = new Y.Doc()
    const docB = new Y.Doc()
    const libA = new Library(docA)
    const ids = ["Alpha", "Bravo", "Charlie"].map((name) => must(libA.createGroup(name, null)))
    // A first move makes keys on A. Then both devices hold the same keys.
    must(libA.placeItem("group", ids[2] as string, null, ids[0] as string))
    sync(docA, docB)
    const libB = new Library(docB)
    // Offline: both put a different folder at the end. Each writes a key after the same neighbor.
    must(libA.placeItem("group", ids[2] as string, null, null))
    must(libB.placeItem("group", ids[1] as string, null, null))
    sync(docA, docB)
    expect(topNames(libA)).toEqual(topNames(libB))
    expect(new Set(topNames(libA)).size).toBe(3)
    expect(libA.tree().groups.length).toBe(3)
  })

  it("makes the same tree for the same key clash on any merge order", () => {
    const docA = new Y.Doc()
    const libA = new Library(docA)
    const x = must(libA.createGroup("X", null))
    const y = must(libA.createGroup("Y", null))
    for (const id of [x, y]) (libA.groups.get(id) as Y.Map<unknown>).set("order", { in: "", key: "V" })
    expect(topNames(libA)).toEqual([x < y ? "X" : "Y", x < y ? "Y" : "X"])
  })

  it("keeps a PDF that goes to the Trash out of the order, and the order after a restore", () => {
    const lib = newLibrary()
    const a = lib.addFile({ name: "A", groupId: null, ...sample })
    const b = lib.addFile({ name: "B", groupId: null, ...sample })
    const c = lib.addFile({ name: "C", groupId: null, ...sample })
    must(lib.placeItem("file", c, null, a))
    must(lib.trashFile(c, 9))
    expect(fileNames(lib)).toEqual(["A", "B"])
    must(lib.restoreFile(c))
    expect(fileNames(lib)).toEqual(["C", "A", "B"])
    expect(lib.file(b)?.order).not.toBeNull()
  })

  it("shows a PDF at the top level when its group is gone", () => {
    const lib = newLibrary()
    const g = must(lib.createGroup("G", null))
    const f = lib.addFile({ name: "F", groupId: g, ...sample })
    must(lib.placeItem("file", f, g, null))
    ;(lib.files.get(f) as Y.Map<unknown>).set("groupId", "gone")
    expect(lib.file(f)?.groupId).toBeNull()
    expect(lib.file(f)?.order).toBeNull()
    expect(fileNames(lib)).toEqual(["F"])
  })
})
