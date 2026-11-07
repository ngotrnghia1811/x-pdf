import { describe, expect, it } from "vitest"
import * as Y from "yjs"
import { Library } from "../src/library/library-model"
import { checkName, compareNames } from "../src/library/names"

function newLibrary(): Library {
  return new Library(new Y.Doc())
}

function must<T>(result: { ok: true; value: T } | { ok: false; reason: string }): T {
  if (!result.ok) throw new Error(result.reason)
  return result.value
}

const sample = { sha256: "aa", size: 10, pageCount: 2 }

describe("library", () => {
  it("makes nested groups and sorts them like Finder", () => {
    const lib = newLibrary()
    const work = must(lib.createGroup("Work", null))
    must(lib.createGroup("2026", work))
    must(lib.createGroup("10 notes", work))
    must(lib.createGroup("9 notes", work))
    lib.addFile({ name: "b.pdf", groupId: null, ...sample })
    lib.addFile({ name: "A", groupId: null, ...sample })
    const tree = lib.tree()
    expect(tree.groups.map((g) => g.name)).toEqual(["Work"])
    expect(tree.groups[0]?.groups.map((g) => g.name)).toEqual(["9 notes", "10 notes", "2026"])
    expect(tree.files.map((f) => f.name)).toEqual(["A", "b.pdf"])
    expect(compareNames("file2", "file10")).toBeLessThan(0)
  })

  it("applies the name rules", () => {
    expect(checkName("  Notes  ")).toEqual({ ok: true, name: "Notes" })
    expect(checkName("a/b").ok).toBe(false)
    expect(checkName("a:b").ok).toBe(false)
    expect(checkName(".hidden").ok).toBe(false)
    expect(checkName("   ").ok).toBe(false)
    expect(checkName("x".repeat(201)).ok).toBe(false)
    expect(checkName("x".repeat(200)).ok).toBe(true)
    const lib = newLibrary()
    must(lib.createGroup("Work", null))
    expect(lib.createGroup("work", null).ok).toBe(false)
    const a = lib.addFile({ name: "Paper", groupId: null, ...sample })
    lib.addFile({ name: "Other", groupId: null, ...sample })
    expect(lib.renameFile(a, "OTHER").ok).toBe(false)
    expect(lib.renameFile(a, "Paper 1").ok).toBe(true)
    // A PDF that comes in with a taken name gets a number.
    const b = lib.addFile({ name: "Other", groupId: null, ...sample })
    expect(lib.file(b)?.name).toBe("Other 2")
    const c = lib.addFile({ name: ".a/b:c", groupId: null, ...sample })
    expect(lib.file(c)?.name).toBe("a-b-c")
  })

  it("moves files and groups, and refuses moves into itself", () => {
    const lib = newLibrary()
    const work = must(lib.createGroup("Work", null))
    const year = must(lib.createGroup("2026", work))
    const deep = must(lib.createGroup("Deep", year))
    const file = lib.addFile({ name: "Paper", groupId: null, ...sample })
    must(lib.moveFile(file, year))
    expect(lib.file(file)?.groupId).toBe(year)
    expect(lib.groupPath(year)).toBe("Work/2026")
    expect(lib.moveGroup(work, work).ok).toBe(false)
    expect(lib.moveGroup(work, deep).ok).toBe(false)
    must(lib.moveGroup(deep, null))
    expect(lib.tree().groups.map((g) => g.name)).toEqual(["Deep", "Work"])
    lib.addFile({ name: "Paper", groupId: null, ...sample })
    expect(lib.moveFile(file, null).ok).toBe(false)
  })

  it("moves the contents of a deleted group to its parent", () => {
    const lib = newLibrary()
    const work = must(lib.createGroup("Work", null))
    const year = must(lib.createGroup("2026", work))
    const sub = must(lib.createGroup("Q1", year))
    const file = lib.addFile({ name: "Paper", groupId: year, ...sample })
    lib.addFile({ name: "Paper", groupId: work, ...sample })
    must(lib.deleteGroup(year))
    expect(lib.group(year)).toBeNull()
    expect(lib.group(sub)?.parentId).toBe(work)
    expect(lib.file(file)?.groupId).toBe(work)
    expect(lib.file(file)?.name).toBe("Paper 2")
  })

  it("trashes, restores and empties the Trash with shared bytes", () => {
    const lib = newLibrary()
    const year = must(lib.createGroup("2026", null))
    const a = lib.addFile({ name: "A", groupId: year, ...sample, sha256: "same" })
    const b = lib.addFile({ name: "B", groupId: null, ...sample, sha256: "same" })
    const c = lib.addFile({ name: "C", groupId: null, ...sample, sha256: "only-c" })
    must(lib.trashFile(a, 1))
    must(lib.trashFile(c, 2))
    expect(lib.trash().map((f) => f.name)).toEqual(["C", "A"])
    expect(lib.tree().groups[0]?.files).toEqual([])
    // A new file takes the name of the trashed one. Restore then adds a number.
    lib.addFile({ name: "A", groupId: year, ...sample })
    must(lib.restoreFile(a))
    expect(lib.file(a)?.trashedAt).toBeNull()
    expect(lib.file(a)?.name).toBe("A 2")
    expect(lib.file(a)?.groupId).toBe(year)
    must(lib.trashFile(a, 3))
    const result = lib.emptyTrash()
    expect(result.fileIds.sort()).toEqual([a, c].sort())
    // "same" stays, because B uses it.
    expect(result.unusedSha256).toEqual(["only-c"])
    expect(lib.file(b)).not.toBeNull()
    expect(lib.trash()).toEqual([])
  })

  it("keeps the bytes that another PDF names in sources when the Trash is emptied", () => {
    const lib = newLibrary()
    const hex = (digit: string) => digit.repeat(64)
    const owner = lib.addFile({ name: "Owner", groupId: null, ...sample, sha256: hex("a") })
    const source = lib.addFile({ name: "Source", groupId: null, ...sample, sha256: hex("b") })
    const other = lib.addFile({ name: "Other", groupId: null, ...sample, sha256: hex("c") })
    lib.addSources(owner, [hex("b"), hex("b"), "not a sha"])
    expect(lib.file(owner)?.sources).toEqual([hex("b")])
    // A second call with the same value writes nothing.
    let writes = 0
    lib.doc.on("update", () => (writes += 1))
    lib.addSources(owner, [hex("b")])
    expect(writes).toBe(0)
    must(lib.trashFile(source, 1))
    must(lib.trashFile(other, 2))
    const result = lib.emptyTrash()
    // The bytes of Source stay for the joined pages. The bytes of Other go.
    expect(result.unusedSha256).toEqual([hex("c")])
    expect(lib.file(owner)?.sources).toEqual([hex("b")])
  })

  it("shows a file or group with a missing group at the top level", () => {
    const lib = newLibrary()
    const file = lib.addFile({ name: "A", groupId: null, ...sample })
    const group = must(lib.createGroup("G", null))
    lib.files.get(file)?.set("groupId", "gone")
    lib.groups.get(group)?.set("parentId", "gone")
    expect(lib.file(file)?.groupId).toBeNull()
    expect(lib.tree().files.map((f) => f.id)).toEqual([file])
    expect(lib.tree().groups.map((g) => g.id)).toEqual([group])
  })

  it("breaks a parent cycle from two devices the same way on both", () => {
    const docA = new Y.Doc()
    const docB = new Y.Doc()
    const libA = new Library(docA)
    const x = must(libA.createGroup("X", null))
    const y = must(libA.createGroup("Y", null))
    Y.applyUpdate(docB, Y.encodeStateAsUpdate(docA))
    const libB = new Library(docB)
    // Offline: A moves X into Y, and B moves Y into X.
    must(libA.moveGroup(x, y))
    must(libB.moveGroup(y, x))
    Y.applyUpdate(docB, Y.encodeStateAsUpdate(docA))
    Y.applyUpdate(docA, Y.encodeStateAsUpdate(docB))
    for (const lib of [libA, libB]) {
      const tree = lib.tree()
      expect(tree.groups.length).toBe(1)
      expect(tree.groups[0]?.groups.length).toBe(1)
      expect(lib.groupPath(x).split("/").length + lib.groupPath(y).split("/").length).toBe(3)
    }
    expect(libA.tree().groups[0]?.id).toBe(libB.tree().groups[0]?.id)
    // The app can still make moves after the cycle.
    must(libA.moveGroup(x, null))
  })

  it("keeps the page kind of a notebook and syncs it", () => {
    const docA = new Y.Doc()
    const docB = new Y.Doc()
    const libA = new Library(docA)
    const libB = new Library(docB)
    const book = libA.addFile({ name: "Maths", groupId: null, ...sample, pageCount: 1, notebook: "grid" })
    const plain = libA.addFile({ name: "Paper", groupId: null, ...sample })
    Y.applyUpdate(docB, Y.encodeStateAsUpdate(docA))
    expect(libB.file(book)?.notebook).toBe("grid")
    expect(libB.file(plain)?.notebook).toBeNull()
  })

  it("drops a notebook value that is not a page kind", () => {
    const doc = new Y.Doc()
    const lib = new Library(doc)
    const id = lib.addFile({ name: "Paper", groupId: null, ...sample })
    ;(lib.files.get(id) as Y.Map<unknown>).set("notebook", "dotted")
    expect(lib.file(id)?.notebook).toBeNull()
  })
})
