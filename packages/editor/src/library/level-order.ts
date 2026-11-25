import { compareNames } from "./names"
import { orderBetween, orderSeries } from "./order-key"

// The order of the groups or the PDFs of one level of the file list (unit 4.13, Q-A 2:16.5).
// Pure code.
//
// A row has an order key when a person moved a row in its level (see library-model.ts).

export interface Orderable {
  id: string
  name: string
  // The key that is valid in this level, or null.
  order: string | null
}

// The ways to sort a level.
// WHY a mode: the sort button of a later unit (Q-A 2:16.5 note) adds name, date and type next to
// the manual order. The data stays the same. Only this function learns the new modes.
export type SortMode = "manual"

// "manual": the rows with a key come first, in key order. The rows with no key come after them,
// by name. A level that nobody moved has no key, so it shows the name order of unit 1.2.
// WHY the id at the end: two devices can write the same key. Every device must show the same order.
export function sortLevel<T extends Orderable>(items: readonly T[], mode: SortMode = "manual"): T[] {
  if (mode !== "manual") throw new Error(`Unknown sort mode: ${String(mode)}`)
  return [...items].sort((a, b) => {
    if (a.order !== null && b.order !== null) return a.order < b.order ? -1 : a.order > b.order ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0
    if (a.order !== null) return -1
    if (b.order !== null) return 1
    return compareNames(a.name, b.name) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  })
}

const REKEY_LENGTH = 24

// True when every row has a key and the keys rise one by one. Only then can a move write one
// key between two neighbors.
function keysRise(rows: readonly Orderable[]): boolean {
  let last: string | null = null
  for (const row of rows) {
    if (row.order === null || (last !== null && row.order <= last)) return false
    last = row.order
  }
  return true
}

// The keys to write when `movingId` goes before the row `beforeId` of the same level (at the end
// when `beforeId` is null or not in the level). `shown` is the level as the list shows it now.
// The answer maps a row id to its new key. It always holds `movingId`.
//
// - Keys that rise: one key between the two neighbors. One write.
// - No keys yet, a new row with no key, or a clash of two keys: a new key for every row, in the
//   order that the list shows with the moved row at its new place. WHY: the list must show the same
//   order before and after the move for every row that did not move.
export function placeKeys(shown: readonly Orderable[], movingId: string, beforeId: string | null): Map<string, string> {
  const others = shown.filter((row) => row.id !== movingId)
  const at = beforeId === null ? -1 : others.findIndex((row) => row.id === beforeId)
  const index = at < 0 ? others.length : at
  const keys = new Map<string, string>()
  if (keysRise(others)) {
    const key = orderBetween(others[index - 1]?.order ?? null, others[index]?.order ?? null)
    // WHY a limit: many moves at one place make a key longer by one digit for each few moves.
    // A key over the limit starts a new series, so no key reaches the length that isOrderKey refuses.
    if (key.length <= REKEY_LENGTH) {
      keys.set(movingId, key)
      return keys
    }
  }
  const row = shown.find((item) => item.id === movingId)
  const sequence = [...others.slice(0, index), row ?? { id: movingId, name: "", order: null }, ...others.slice(index)]
  const series = orderSeries(sequence.length)
  sequence.forEach((item, position) => {
    const key = series[position] as string
    if (item.id === movingId || item.order !== key) keys.set(item.id, key)
  })
  return keys
}

// The keys that make the manual order equal to the order that the list shows now, for a level
// where nobody moved a row, or where a sort kind other than Custom shows another order.
// The answer is empty when the keys already rise in that order.
// WHY: a drag in the Name, Date or Type order switches the list to Custom (Q-A 2:17.3 line 4). The
// rows of the level must keep the order that the person saw, with the dropped row at its new place.
export function adoptKeys(shown: readonly Orderable[]): Map<string, string> {
  const keys = new Map<string, string>()
  if (keysRise(shown)) return keys
  const series = orderSeries(shown.length)
  shown.forEach((row, position) => keys.set(row.id, series[position] as string))
  return keys
}

// The id of the row after `id` in the level, or null when `id` is last or not in the level.
export function nextRowId(shown: readonly { id: string }[], id: string): string | null {
  const at = shown.findIndex((row) => row.id === id)
  return at < 0 ? null : (shown[at + 1]?.id ?? null)
}
