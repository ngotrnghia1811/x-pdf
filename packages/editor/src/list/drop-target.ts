import type { ItemKind } from "../library/library-model"

// Where a drag drops in the file list (unit 4.13, Q-A 2:15.2, Q-A 2:16.5). Pure code.
//
// The list is a flat list of rows in screen order. Each row has a depth and a parent group.
// A drop has two forms:
// - "into": the middle of a group row puts the item inside that group, as before unit 4.13.
// - "line": a line between two rows puts the item at that place of a level.
//
// WHY slots: a line is only at a place that exists. A folder goes before a folder or after the last
// folder of a level. A PDF goes before a PDF or after the last PDF of a level. The groups come
// before the PDFs in every level (Q-A 6.3), so there is no line for a PDF between two groups.

export interface DropRow {
  id: string
  kind: ItemKind
  // The group that holds the row, or null at the top level.
  parentId: string | null
  depth: number
  top: number
  bottom: number
}

export interface DropSlot {
  parentId: string | null
  // The row of the same kind that the item goes before, or null for the end of the level.
  beforeId: string | null
  depth: number
  // The line is between row `boundary - 1` and row `boundary`.
  boundary: number
}

export type DropHit =
  | { type: "into"; groupId: string }
  | { type: "line"; parentId: string | null; beforeId: string | null; depth: number; boundary: number; y: number }

export interface DropQuery {
  rows: readonly DropRow[]
  // The kind of the item that moves.
  kind: ItemKind
  x: number
  y: number
  // The left edge of the content at depth 0, and the width of one level.
  contentLeft: number
  step: number
  // False when the item is already at the place, or the place is not allowed.
  canPlace(parentId: string | null, beforeId: string | null): boolean
  canMoveInto(groupId: string): boolean
}

// Every place where an item of `kind` can go, grouped by the line (the boundary) where it shows.
export function dropSlots(rows: readonly DropRow[], kind: ItemKind): Map<number, DropSlot[]> {
  const slots = new Map<number, DropSlot[]>()
  const add = (slot: DropSlot): void => {
    const list = slots.get(slot.boundary)
    if (list) list.push(slot)
    else slots.set(slot.boundary, [slot])
  }
  rows.forEach((row, index) => {
    if (row.kind !== kind) return
    add({ parentId: row.parentId, beforeId: row.id, depth: row.depth, boundary: index })
    // The rows below a group with a bigger depth belong to it. The next row of the level follows them.
    let end = index + 1
    while (end < rows.length && (rows[end] as DropRow).depth > row.depth) end++
    const next = rows[end]
    const last = !next || next.depth !== row.depth || next.parentId !== row.parentId || next.kind !== kind
    if (last) add({ parentId: row.parentId, beforeId: null, depth: row.depth, boundary: end })
  })
  return slots
}

// The height on the screen of the line at a boundary.
export function boundaryY(rows: readonly DropRow[], boundary: number): number {
  if (boundary <= 0) return (rows[0] as DropRow).top
  if (boundary >= rows.length) return (rows[rows.length - 1] as DropRow).bottom
  return ((rows[boundary - 1] as DropRow).bottom + (rows[boundary] as DropRow).top) / 2
}

// The group row: the middle half is "into", the top and bottom quarters are the lines next to it.
// The PDF row: the top half is the line above, the bottom half is the line below.
// A gap between two rows is the top of the row below.
// WHY a quarter: a finger is wide and the middle half stays the same target as before.
const EDGE_QUARTER = 0.25

export function findDrop(query: DropQuery): DropHit | null {
  const { rows, y } = query
  const last = rows[rows.length - 1]
  const first = rows[0]
  if (!first || !last || y < first.top || y > last.bottom) return null
  const index = rows.findIndex((row) => y <= row.bottom)
  const row = rows[index] as DropRow
  let above: boolean
  let into = false
  if (y < row.top) above = true
  else {
    const at = (y - row.top) / Math.max(1, row.bottom - row.top)
    if (row.kind === "group") {
      into = at >= EDGE_QUARTER && at <= 1 - EDGE_QUARTER
      above = at < 0.5
    } else above = at < 0.5
  }
  const hereInto: DropHit | null = row.kind === "group" && query.canMoveInto(row.id) ? { type: "into", groupId: row.id } : null
  if (into && hereInto) return hereInto
  const boundary = above ? index : index + 1
  const slots = (dropSlots(rows, query.kind).get(boundary) ?? []).filter((slot) => query.canPlace(slot.parentId, slot.beforeId))
  if (slots.length === 0) return hereInto
  // Several levels end at one line. The pointer to the right picks the inner level.
  const wanted = (query.x - query.contentLeft) / Math.max(1, query.step)
  let best = slots[0] as DropSlot
  for (const slot of slots) if (Math.abs(slot.depth - wanted) < Math.abs(best.depth - wanted) || (Math.abs(slot.depth - wanted) === Math.abs(best.depth - wanted) && slot.depth > best.depth)) best = slot
  return { type: "line", parentId: best.parentId, beforeId: best.beforeId, depth: best.depth, boundary, y: boundaryY(rows, boundary) }
}
