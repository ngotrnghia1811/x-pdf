import { TOOLBAR_BUTTONS, type ToolbarButtonId } from "./toolbar-buttons"

export const TOOLBAR_PARTS = ["left", "middle", "right"] as const
export type ToolbarPart = (typeof TOOLBAR_PARTS)[number]
export type ToolbarOrder = Record<ToolbarPart, ToolbarButtonId[]>

export function defaultToolbarOrder(): ToolbarOrder {
  return {
    left: ["files", "side-panel", "page-number", "fit"],
    middle: ["pen", "highlighter", "eraser", "lasso", "select-text", "text", "comment", "picture", "color", "size"],
    right: ["undo", "redo", "search", "export", "bookmark", "lock", "sync", "settings", "fold", "hide"],
  }
}

export function parseToolbarOrder(saved: unknown): ToolbarOrder {
  const defaults = defaultToolbarOrder()
  if (typeof saved !== "object" || saved === null || Array.isArray(saved)) return defaults
  const object = saved as Record<string, unknown>
  const valid = new Set<string>(TOOLBAR_BUTTONS.map((info) => info.id))
  const seen = new Set<string>()
  const order: ToolbarOrder = { left: [], middle: [], right: [] }
  for (const part of TOOLBAR_PARTS) {
    const list = object[part]
    if (!Array.isArray(list)) continue
    for (const id of list) {
      if (typeof id !== "string" || !valid.has(id) || seen.has(id)) continue
      order[part].push(id as ToolbarButtonId)
      seen.add(id)
    }
  }
  for (const part of TOOLBAR_PARTS) {
    const list = order[part]
    for (const [index, id] of defaults[part].entries()) {
      if (seen.has(id)) continue
      // WHY use the next neighbor: a new button enters its default place in old orders.
      const next = defaults[part].slice(index + 1).find((other) => list.includes(other))
      list.splice(next ? list.indexOf(next) : list.length, 0, id)
      seen.add(id)
    }
  }
  return order
}

export function moveToolbarButton(order: ToolbarOrder, id: ToolbarButtonId, part: ToolbarPart, slot: number): ToolbarOrder {
  const next = parseToolbarOrder(order)
  for (const key of TOOLBAR_PARTS) next[key] = next[key].filter((other) => other !== id)
  next[part].splice(Math.max(0, Math.min(next[part].length, slot)), 0, id)
  return next
}
