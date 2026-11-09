export type PanelSide = "left" | "right"

export function clampPanelWidth(value: unknown, viewport: number, fallback: number): number {
  const max = Math.max(0, viewport / 2)
  const min = Math.min(200, max)
  const width = typeof value === "number" && Number.isFinite(value) ? value : fallback
  return Math.max(min, Math.min(max, width))
}
