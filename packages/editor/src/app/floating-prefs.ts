import { TOOLBAR_BUTTONS, type ToolbarButtonId } from "./toolbar-buttons"

export interface FloatingPrefs {
  enabled: boolean
  buttons: ToolbarButtonId[]
  order: ToolbarButtonId[]
  x: number
  y: number
  vertical: boolean
  folded: boolean
}

export function defaultFloatingPrefs(): FloatingPrefs {
  const buttons: ToolbarButtonId[] = ["pen", "highlighter", "eraser", "lasso", "color", "size", "undo", "redo"]
  return { enabled: false, buttons, order: [...buttons, ...TOOLBAR_BUTTONS.map((b) => b.id).filter((id) => !buttons.includes(id))], x: 0.5, y: 0.2, vertical: false, folded: false }
}

export function parseFloatingPrefs(value: unknown): FloatingPrefs {
  const defaults = defaultFloatingPrefs()
  if (!value || typeof value !== "object") return defaults
  const saved = value as Partial<FloatingPrefs>
  const valid = (ids: unknown): ToolbarButtonId[] => Array.isArray(ids) ? [...new Set(ids.filter((id): id is ToolbarButtonId => defaults.order.includes(id)))] : []
  const order = valid(saved.order)
  const fraction = (n: unknown, fallback: number): number => typeof n === "number" && Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : fallback
  return { enabled: saved.enabled === true, buttons: Array.isArray(saved.buttons) ? valid(saved.buttons) : defaults.buttons, order: [...order, ...defaults.order.filter((id) => !order.includes(id))], x: fraction(saved.x, defaults.x), y: fraction(saved.y, defaults.y), vertical: saved.vertical === true, folded: saved.folded === true }
}

export function floatingPlace(x: number, y: number, width: number, height: number, viewWidth: number, viewHeight: number): { left: number; top: number } {
  return { left: 8 + Math.max(0, viewWidth - width - 16) * x, top: 8 + Math.max(0, viewHeight - height - 16) * y }
}

export function floatingFraction(position: number, size: number, view: number): number {
  return Math.max(0, Math.min(1, (position - 8) / Math.max(1, view - size - 16)))
}
