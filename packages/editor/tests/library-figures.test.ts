import { describe, expect, it } from "vitest"
import * as Y from "yjs"
import { Library } from "../src/library/library-model"

const sample = { sha256: "aa", size: 10, pageCount: 2 }
const hero = { id: "0123456789abcdef0123", figure: "blog-figures/hero.png", sha256: "bb", size: 50, figureSha: "cc" }

function newLibrary(): Library {
  return new Library(new Y.Doc())
}

describe("library figures", () => {
  it("adds a figure that the tree and the PDF list never show", () => {
    const lib = newLibrary()
    lib.addFile({ name: "Notes", groupId: null, ...sample })
    expect(lib.addFigure(hero, 1000)).toBe(true)
    const figure = lib.file(hero.id)
    expect(figure).toMatchObject({ name: "hero", figure: "blog-figures/hero.png", figureSha: "cc", pageCount: 1, groupId: null, trashedAt: null, addedAt: 1000, figureGone: null })
    expect(lib.tree().files.map((file) => file.name)).toEqual(["Notes"])
    expect(lib.pdfFiles().map((file) => file.name)).toEqual(["Notes"])
    expect(lib.allFiles().map((file) => file.name).sort()).toEqual(["Notes", "hero"])
    expect(lib.figures().map((file) => file.name)).toEqual(["hero"])
  })

  it("does nothing when the entry exists", () => {
    const lib = newLibrary()
    expect(lib.addFigure(hero)).toBe(true)
    expect(lib.addFigure({ ...hero, sha256: "zz" })).toBe(false)
    expect(lib.file(hero.id)?.sha256).toBe("bb")
  })

  it("lets a figure and a PDF share a name", () => {
    const lib = newLibrary()
    lib.addFile({ name: "hero", groupId: null, ...sample })
    lib.addFigure(hero)
    expect(lib.pdfFiles().map((file) => file.name)).toEqual(["hero"])
    expect(lib.file(hero.id)?.name).toBe("hero")
    expect(lib.trashFile(hero.id).ok).toBe(true)
    expect(lib.restoreFile(hero.id).ok).toBe(true)
    expect(lib.file(hero.id)?.name).toBe("hero")
  })

  it("keeps the entry id and the page count when the picture changes", () => {
    const lib = newLibrary()
    lib.addFigure(hero)
    expect(lib.replaceFigure(hero.id, { sha256: "dd", size: 70, figureSha: "ee" }).ok).toBe(true)
    expect(lib.file(hero.id)).toMatchObject({ sha256: "dd", size: 70, figureSha: "ee", pageCount: 1, figure: "blog-figures/hero.png" })
    expect(lib.replaceFigure("none", { sha256: "dd", size: 70, figureSha: "ee" }).ok).toBe(false)
    const pdf = lib.addFile({ name: "Notes", groupId: null, ...sample })
    expect(lib.replaceFigure(pdf, { sha256: "dd", size: 70, figureSha: "ee" }).ok).toBe(false)
  })

  it("marks a figure gone and back, and the Trash shows it", () => {
    const lib = newLibrary()
    lib.addFigure(hero)
    lib.markFigureGone(hero.id, 5000)
    lib.trashFile(hero.id, 5000)
    expect(lib.file(hero.id)?.figureGone).toBe(5000)
    expect(lib.figures()).toEqual([])
    expect(lib.trash().map((file) => file.id)).toEqual([hero.id])
    lib.markFigureGone(hero.id, null)
    expect(lib.file(hero.id)?.figureGone).toBeNull()
    const pdf = lib.addFile({ name: "Notes", groupId: null, ...sample })
    lib.markFigureGone(pdf, 7)
    expect(lib.file(pdf)?.figureGone).toBeNull()
  })

  it("refuses a rename and a move of a figure", () => {
    const lib = newLibrary()
    lib.addFigure(hero)
    const group = lib.createGroup("Work", null)
    expect(lib.renameFile(hero.id, "other").ok).toBe(false)
    expect(group.ok && lib.moveFile(hero.id, group.value).ok).toBe(false)
    expect(lib.file(hero.id)).toMatchObject({ name: "hero", groupId: null })
  })

  it("sorts the figures by path and keeps tags", () => {
    const lib = newLibrary()
    lib.addFigure({ ...hero, id: "a1", figure: "blog-figures/b.png" })
    lib.addFigure({ ...hero, id: "a2", figure: "blog-figures/a/z.png" })
    lib.addFigure({ ...hero, id: "a3", figure: "blog-figures/a.png" })
    expect(lib.figures().map((file) => file.figure)).toEqual(["blog-figures/a.png", "blog-figures/a/z.png", "blog-figures/b.png"])
    expect(lib.setTags("file", "a1", ["red"]).ok).toBe(true)
    expect(lib.file("a1")?.tags).toEqual(["red"])
  })

  it("keeps the bytes of a figure named while the Trash is emptied for others", () => {
    const lib = newLibrary()
    lib.addFigure(hero)
    const pdf = lib.addFile({ name: "Notes", groupId: null, ...sample })
    lib.trashFile(pdf)
    const emptied = lib.emptyTrash()
    expect(emptied.fileIds).toEqual([pdf])
    expect(emptied.unusedSha256).toEqual(["aa"])
    expect(lib.file(hero.id)).not.toBeNull()
  })
})
