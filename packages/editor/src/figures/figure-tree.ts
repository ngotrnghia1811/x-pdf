import type { FileInfo } from "../library/library-model"
import { compareNames } from "../library/names"
import { figureFolders } from "./figure-path"

// The folders of the Figures part (unit 4.14, Q-A 2:16.4 line 3). Pure code.
//
// A folder row has the name of a folder of the figure folder, nested like the folders of the disk.
// The top row is the figure folder itself. WHY no stored folders: the path of each figure holds them,
// so every device builds the same rows from the same library, and x-pdf never writes a folder.

export interface FigureFolder {
  // The path of the folder from the top, for example "blog-figures/deep". It is also the key of the
  // open state on this device.
  path: string
  name: string
  folders: FigureFolder[]
  figures: FileInfo[]
  // The number of figures in this folder and in the folders below it.
  count: number
}

function find(list: FigureFolder[], path: string, name: string): FigureFolder {
  let folder = list.find((item) => item.path === path)
  if (!folder) {
    folder = { path, name, folders: [], figures: [], count: 0 }
    list.push(folder)
  }
  return folder
}

// The figures must have a "figure" path. Folders sort before figures, each in the name order of Finder.
export function figureTree(figures: readonly FileInfo[]): FigureFolder[] {
  const top: FigureFolder[] = []
  for (const figure of figures) {
    const names = figureFolders(figure.figure ?? "")
    if (names.length === 0) continue
    let level = top
    let folder: FigureFolder | null = null
    for (let depth = 0; depth < names.length; depth++) {
      folder = find(level, names.slice(0, depth + 1).join("/"), names[depth] as string)
      folder.count++
      level = folder.folders
    }
    folder?.figures.push(figure)
  }
  const sort = (list: FigureFolder[]): void => {
    list.sort((a, b) => compareNames(a.name, b.name))
    for (const folder of list) {
      folder.figures.sort((a, b) => compareNames(a.name, b.name))
      sort(folder.folders)
    }
  }
  sort(top)
  return top
}
