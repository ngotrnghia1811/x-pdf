import { sortLevel, type Orderable } from "./level-order"
import { compareNames } from "./names"

// The sort kinds of the file list (unit 4.13, Q-A 2:17.2, Q-A 2:17.3). Pure code.
//
// Every kind sorts the PDF folders and the PDFs of each level. Folders stay above PDFs in every kind,
// because the list draws the folders of a level first (Q-A 6.3). Each kind sorts its own two lists.
// WHY a kind and a flag: the choice stays on one device (prefs.ts). The data in Yjs does not change.

export const SORT_KINDS = ["name", "changed", "added", "type", "custom"] as const
export type SortKind = (typeof SORT_KINDS)[number]

export interface SortChoice {
  kind: SortKind
  // Flips the kind in use. Custom has no reverse (Q-A 2:17.3).
  reverse: boolean
}

// WHY Name: it is the order that every device showed before the sort button (Q-A 2:17.3 line 5).
export const DEFAULT_SORT: SortChoice = { kind: "name", reverse: false }
export const CUSTOM_SORT: SortChoice = { kind: "custom", reverse: false }

export const SORT_LABELS: Record<SortKind, string> = {
  name: "Name",
  changed: "Date changed",
  added: "Date added",
  type: "Type",
  custom: "Custom",
}

// The saved choice of this device. A value that is not a kind gives the default.
export function parseSortChoice(saved: unknown): SortChoice {
  const value = saved as Partial<SortChoice> | null
  const kind = SORT_KINDS.find((one) => one === value?.kind)
  if (kind === undefined) return { ...DEFAULT_SORT }
  return { kind, reverse: kind !== "custom" && value?.reverse === true }
}

export interface SortableFile extends Orderable {
  addedAt: number
  changedAt: number | null
  // Set for a notebook (a PDF that the app made with blank pages), else null.
  notebook: string | null
}

// The date that a kind sorts a PDF by. WHY the added date for a PDF with no change: the list shows
// that date for it (date-text.ts rowTime), so the order matches what the person reads.
export function fileDate(file: Pick<SortableFile, "addedAt" | "changedAt">, kind: "changed" | "added"): number {
  return kind === "added" ? file.addedAt : (file.changedAt ?? file.addedAt)
}

// The newest date of the PDFs in a folder, at any depth. A folder with no PDF has null.
export interface FolderDate {
  changed: number | null
  added: number | null
}

export interface DatedFile {
  groupId: string | null
  addedAt: number
  changedAt: number | null
  trashedAt: number | null
}

// `parents` maps each group id to the id of the group above it, or null at the top level.
// A PDF in the Trash counts for no folder. The walk stops at a group that repeats, so a cycle ends.
export function folderDates(parents: ReadonlyMap<string, string | null>, files: readonly DatedFile[]): Map<string, FolderDate> {
  const dates = new Map<string, FolderDate>()
  for (const file of files) {
    if (file.trashedAt !== null) continue
    const changed = fileDate(file, "changed")
    const seen = new Set<string>()
    let at = file.groupId
    while (at !== null && parents.has(at) && !seen.has(at)) {
      seen.add(at)
      const date = dates.get(at) ?? { changed: null, added: null }
      date.changed = date.changed === null ? changed : Math.max(date.changed, changed)
      date.added = date.added === null ? file.addedAt : Math.max(date.added, file.addedAt)
      dates.set(at, date)
      at = parents.get(at) ?? null
    }
  }
  return dates
}

// WHY the id at the end of each rule: two rows can have the same date or name. Every device must
// show the same order.
function byId(a: { id: string }, b: { id: string }): number {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

function byName(a: Orderable, b: Orderable): number {
  return compareNames(a.name, b.name) || byId(a, b)
}

// The PDFs of one level.
// - name: A to Z.
// - changed and added: the newest first.
// - type: notebooks first, then the other PDFs, each by name.
// - custom: the manual order (level-order.ts).
// Reverse flips the first rule only. Rows with the same date or type keep the name order.
export function sortFiles<T extends SortableFile>(files: readonly T[], choice: SortChoice): T[] {
  const flip = choice.reverse ? -1 : 1
  switch (choice.kind) {
    case "custom":
      return sortLevel(files)
    case "name":
      return [...files].sort((a, b) => flip * compareNames(a.name, b.name) || byId(a, b))
    case "changed":
    case "added": {
      const kind = choice.kind
      return [...files].sort((a, b) => flip * (fileDate(b, kind) - fileDate(a, kind)) || byName(a, b))
    }
    case "type": {
      const rank = (file: SortableFile): number => (file.notebook !== null ? 0 : 1)
      return [...files].sort((a, b) => flip * (rank(a) - rank(b)) || byName(a, b))
    }
  }
}

// The folders of one level, by the same kind (Q-A 2:17.2).
// - changed and added: the newest PDF inside the folder, at any depth, first.
//   A folder with no PDF has no date. It goes after the folders with a date, by name, also in reverse.
// - type: a folder has no type, so the folders stay A to Z, also in reverse.
export function sortGroups<T extends Orderable>(groups: readonly T[], choice: SortChoice, dates: ReadonlyMap<string, FolderDate>): T[] {
  const flip = choice.reverse ? -1 : 1
  switch (choice.kind) {
    case "custom":
      return sortLevel(groups)
    case "name":
      return [...groups].sort((a, b) => flip * compareNames(a.name, b.name) || byId(a, b))
    case "type":
      return [...groups].sort(byName)
    case "changed":
    case "added": {
      const kind = choice.kind
      const dateOf = (group: T): number | null => dates.get(group.id)?.[kind] ?? null
      return [...groups].sort((a, b) => {
        const x = dateOf(a)
        const y = dateOf(b)
        if (x === null && y === null) return byName(a, b)
        if (x === null) return 1
        if (y === null) return -1
        return flip * (y - x) || byName(a, b)
      })
    }
  }
}
