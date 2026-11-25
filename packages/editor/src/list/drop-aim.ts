import type { ItemKind } from "../library/library-model"
import { findDrop, type DropRow } from "./drop-target"

// Reads the rows of the file list from the screen and asks findDrop where the pointer drops
// (unit 4.13, Q-A 2:15.2, Q-A 2:16.5). The tree rows carry data-parent and data-depth (file-list.ts).
// A row of the Recent part or of a found list has no data-parent, so it is no place for a line.

export type Aim =
  | { type: "into"; element: HTMLElement; groupId: string | null }
  | { type: "line"; parentId: string | null; beforeId: string | null; top: number; left: number; width: number }

export interface AimHost {
  canPlace(parentId: string | null, beforeId: string | null): boolean
  canMoveInto(groupId: string): boolean
}

// One level of the list is 2.75rem wide (style.css, .indent) when no row shows the width.
const STEP_REM = 2.75

export function aimAtLine(root: HTMLElement, kind: ItemKind, x: number, y: number, host: AimHost): Aim | null {
  const nodes = [...root.querySelectorAll<HTMLElement>(".row[data-parent]")]
  const first = nodes[0]
  if (!first) return null
  // WHY the box of the list: a row that scrolled out of the list keeps its place on the screen.
  // The pointer over the find bar must not hit it.
  const box = root.getBoundingClientRect()
  if (x < box.left || x > box.right || y < box.top || y > box.bottom) return null
  const rows: DropRow[] = nodes.map((node) => {
    const box = node.getBoundingClientRect()
    const parent = node.dataset["parent"] ?? ""
    return { id: node.dataset["id"] ?? "", kind: node.dataset["drag"] === "group" ? "group" : "file", parentId: parent === "" ? null : parent, depth: Number(node.dataset["depth"] ?? 0), top: box.top, bottom: box.bottom }
  })
  // The width of one level comes from a row that is nested. A level is 2.75rem when none is.
  const nested = nodes.find((node) => Number(node.dataset["depth"] ?? 0) > 0)
  const nestedWidth = nested?.querySelector<HTMLElement>(".indent")?.getBoundingClientRect().width ?? 0
  const step = nested && nestedWidth > 0 ? nestedWidth / Number(nested.dataset["depth"]) : parseFloat(getComputedStyle(document.documentElement).fontSize) * STEP_REM
  const contentLeft = first.querySelector<HTMLElement>(".indent")?.getBoundingClientRect().left ?? first.getBoundingClientRect().left
  const hit = findDrop({ rows, kind, x, y, contentLeft, step, canPlace: (parentId, beforeId) => host.canPlace(parentId, beforeId), canMoveInto: (groupId) => host.canMoveInto(groupId) })
  if (!hit) return null
  if (hit.type === "into") {
    const at = rows.findIndex((row) => row.id === hit.groupId && row.kind === "group")
    const element = nodes[at]
    return element ? { type: "into", element, groupId: hit.groupId } : null
  }
  const left = contentLeft + hit.depth * step
  return { type: "line", parentId: hit.parentId, beforeId: hit.beforeId, top: hit.y - box.top + root.scrollTop, left: left - box.left + root.scrollLeft, width: Math.max(24, first.getBoundingClientRect().right - left - 8) }
}
