import { describe, expect, it } from "vitest"
import * as Y from "yjs"
import { figureTree } from "../src/figures/figure-tree"
import { Library } from "../src/library/library-model"

function figures(paths: string[]) {
  const library = new Library(new Y.Doc())
  paths.forEach((figure, index) => library.addFigure({ id: String(index).padStart(20, "0"), figure, sha256: `s${index}`, size: 1, figureSha: `f${index}` }, 1000))
  return library.figures()
}

describe("figure tree", () => {
  it("is empty without figures", () => {
    expect(figureTree([])).toEqual([])
  })

  it("makes one folder row for the figure folder and nests the folders below it", () => {
    const tree = figureTree(figures(["blog-figures/b.png", "blog-figures/a.png", "blog-figures/src/deep/c.png", "blog-figures/src/d.png"]))
    expect(tree.map((folder) => [folder.path, folder.name, folder.count])).toEqual([["blog-figures", "blog-figures", 4]])
    const top = tree[0]
    expect(top?.figures.map((file) => file.name)).toEqual(["a", "b"])
    expect(top?.folders.map((folder) => [folder.path, folder.count])).toEqual([["blog-figures/src", 2]])
    const src = top?.folders[0]
    expect(src?.figures.map((file) => file.name)).toEqual(["d"])
    expect(src?.folders.map((folder) => [folder.path, folder.name, folder.count])).toEqual([["blog-figures/src/deep", "deep", 1]])
  })

  it("keeps a folder with the same name in another place apart", () => {
    const tree = figureTree(figures(["top/x/a.png", "top/y/x/b.png"]))
    const paths = tree[0]?.folders.flatMap((folder) => [folder.path, ...folder.folders.map((child) => child.path)])
    expect(paths).toEqual(["top/x", "top/y", "top/y/x"])
  })

  it("makes one folder row for each figure folder name", () => {
    const tree = figureTree(figures(["one/a.png", "two/b.png"]))
    expect(tree.map((folder) => folder.name)).toEqual(["one", "two"])
  })
})
