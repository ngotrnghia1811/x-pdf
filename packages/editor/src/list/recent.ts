// The Recent part of the file list (Q-A 17.6, Q-A 18.4). Pure code.
//
// - The list holds file ids, newest first, at most 8. Each device keeps its
//   own list in localStorage. It does not sync.
// - An id, not a name: a rename or a move shows at once, because the row reads
//   the live library entry.
// - A trashed PDF stays in the saved list but out of the shown list, so it
//   comes back with Restore while it is still among the last 8. An id whose
//   entry is gone (Empty Trash on any device) is never shown. The next open
//   drops it from the saved list.

export const RECENT_MAX = 8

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

// A PDF was opened: it goes to the top and the same id moves, so there is no
// duplicate. `exists` is false for an id whose entry is gone.
export function openedRecent(list: readonly string[], id: string, exists: (id: string) => boolean): string[] {
  return [id, ...list.filter((other) => other !== id && exists(other))].slice(0, RECENT_MAX)
}

export function removedRecent(list: readonly string[], id: string): string[] {
  return list.filter((other) => other !== id)
}

// The entries to show, in list order: no missing id and no trashed PDF.
export function shownRecent<T extends { trashedAt: number | null }>(list: readonly string[], lookup: (id: string) => T | null): T[] {
  const shown: T[] = []
  for (const id of list) {
    const file = lookup(id)
    if (file !== null && file.trashedAt === null) shown.push(file)
  }
  return shown
}
