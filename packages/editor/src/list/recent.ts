// The Recent part of the file list (Q-A 17.6, Q-A 18.4, Q-A 2:8.7 line 1). Pure code.
//
// - The list holds ids, newest first, at most 8. A PDF is its file id. A diagram
//   is "diagram:" and its key. Each device keeps its own list in localStorage.
//   It does not sync.
// - An id, not a name: a rename or a move shows at once, because the row reads
//   the live library entry or the live diagram entry.
// - A trashed PDF stays in the saved list but out of the shown list, so it
//   comes back with Restore while it is still among the last 8. An id whose
//   entry is gone (Empty Trash on any device) is never shown. The next open
//   drops it from the saved list.
// - A diagram id is never dropped while the diagram list is not here yet. WHY:
//   a start with no hub and no copy of the list would lose the id of the user
//   for good, and the list comes back when the hub answers.

export const RECENT_MAX = 8
const DIAGRAM_PREFIX = "diagram:"

// WHY a prefix: a PDF id is a hex SHA-256 and a diagram key has `|`, so the two
// never meet in one list.
export function recentDiagramId(key: string): string {
  return `${DIAGRAM_PREFIX}${key}`
}

// The key of a diagram id, or null for the id of a PDF.
export function recentDiagramKey(id: string): string | null {
  return id.startsWith(DIAGRAM_PREFIX) && id.length > DIAGRAM_PREFIX.length ? id.slice(DIAGRAM_PREFIX.length) : null
}

// WHY quiet: a broken value is only a lost list. Anything but a list of
// non-empty strings gives the strings that are left, or an empty list.
export function parseRecent(saved: unknown): string[] {
  if (!Array.isArray(saved)) return []
  const ids: string[] = []
  for (const value of saved) {
    if (typeof value === "string" && value !== "" && !ids.includes(value)) ids.push(value)
    if (ids.length === RECENT_MAX) break
  }
  return ids
}

// The diagrams of this device. `listed` is false until the list came from a
// copy on this device or from the hub.
export interface DiagramIndex {
  listed: boolean
  has(key: string): boolean
}

// True when the entry of an id is there, or may still come. `diagrams` is null
// when the app has no diagram list (it did not start).
export function recentExists(id: string, hasFile: (id: string) => boolean, diagrams: DiagramIndex | null): boolean {
  const key = recentDiagramKey(id)
  if (key === null) return hasFile(id)
  return diagrams === null || !diagrams.listed || diagrams.has(key)
}

// A PDF or a diagram was opened: it goes to the top and the same id moves, so
// there is no duplicate. `exists` is false for an id whose entry is gone.
export function openedRecent(list: readonly string[], id: string, exists: (id: string) => boolean): string[] {
  return [id, ...list.filter((other) => other !== id && exists(other))].slice(0, RECENT_MAX)
}

export function removedRecent(list: readonly string[], id: string): string[] {
  return list.filter((other) => other !== id)
}

export type ShownRecent<F, D> = { kind: "file"; id: string; file: F } | { kind: "diagram"; id: string; entry: D }

// The rows to show, in list order: no missing id and no trashed PDF.
export function shownRecent<F extends { trashedAt: number | null }, D>(
  list: readonly string[],
  lookupFile: (id: string) => F | null,
  lookupDiagram: (key: string) => D | null,
): ShownRecent<F, D>[] {
  const shown: ShownRecent<F, D>[] = []
  for (const id of list) {
    const key = recentDiagramKey(id)
    if (key !== null) {
      const entry = lookupDiagram(key)
      if (entry !== null) shown.push({ kind: "diagram", id, entry })
      continue
    }
    const file = lookupFile(id)
    if (file !== null && file.trashedAt === null) shown.push({ kind: "file", id, file })
  }
  return shown
}
