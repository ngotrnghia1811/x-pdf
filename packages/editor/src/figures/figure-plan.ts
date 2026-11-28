import type { FigureFile } from "./figure-types"

// What the figure link does after a scan (unit 4.14). Pure code, no disk and no library.
//
// The link never changes a PNG file. It only changes library entries, so every rule here names an
// entry change. The rules follow Q-A 2:16.3 lines 4 and 5:
// - A new PNG makes a new figure.
// - A PNG with other bytes changes the picture of its figure. The entry stays, so the ink stays.
// - A PNG that vanished moves its figure to the Trash with the ink. The "(ink).png" stays on disk.
// - A PNG that comes back brings its figure back from the Trash.
//
// WHY a mark "gone" on the entry: a person can restore a gone figure from the Trash. The link must
// not trash it again at the next scan. A figure that a person trashed has no mark, and the link
// leaves it in the Trash. A person has no Delete for a figure, so only the link trashes one.

export interface PlanEntry {
  id: string
  // The figure path, for example "blog-figures/hero.png".
  figure: string
  figureSha: string | null
  trashed: boolean
  // True while the entry has the mark "gone".
  gone: boolean
}

export interface FoundFigure {
  id: string
  file: FigureFile
}

export type FigureOp =
  | { kind: "add"; id: string; file: FigureFile }
  | { kind: "replace"; id: string; file: FigureFile }
  // The PNG is there again: remove the mark, and restore the figure when it is in the Trash.
  | { kind: "back"; id: string; restore: boolean }
  | { kind: "gone"; id: string }

// `rootName` is the name of the figure folder. WHY: a figure of another folder stays as it is. A
// person who picks another folder does not lose the figures of the first folder.
export function planFigures(rootName: string, entries: readonly PlanEntry[], found: readonly FoundFigure[]): FigureOp[] {
  const ops: FigureOp[] = []
  const byId = new Map(entries.map((entry) => [entry.id, entry]))
  for (const { id, file } of found) {
    const entry = byId.get(id)
    if (!entry) {
      ops.push({ kind: "add", id, file })
      continue
    }
    if (entry.gone) ops.push({ kind: "back", id, restore: entry.trashed })
    if (entry.figureSha !== file.sha256) ops.push({ kind: "replace", id, file })
  }
  const present = new Set(found.map((item) => item.id))
  for (const entry of entries) {
    if (entry.figure.split("/")[0] !== rootName || present.has(entry.id) || entry.gone || entry.trashed) continue
    ops.push({ kind: "gone", id: entry.id })
  }
  return ops
}
