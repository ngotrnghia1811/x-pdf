// WHY: pinch center speed is not a scroll fling (Q-A 25.5). Two fingers never glide either,
// also a small two-finger pan under the start of the zoom. Their lifts come a few ms apart,
// and the speed of the last finger was a jump of several pages (Q-A 2:8.7 line 3).
// `fingers` is the most fingers that were down in this touch.
export function canFling(fingers: number, scrolling: boolean, ageMs: number): boolean {
  return fingers <= 1 && scrolling && ageMs < 80
}

export function nearestPages(indices: readonly number[], underFingers: number): number[] {
  return [...indices].sort((a, b) => Math.abs(a - underFingers) - Math.abs(b - underFingers) || a - b)
}
