// WHY: pinch center speed is not a scroll fling (Q-A 25.5).
export function canFling(zoomed: boolean, scrolling: boolean, ageMs: number): boolean {
  return !zoomed && scrolling && ageMs < 80
}

export function nearestPages(indices: readonly number[], underFingers: number): number[] {
  return [...indices].sort((a, b) => Math.abs(a - underFingers) - Math.abs(b - underFingers) || a - b)
}
