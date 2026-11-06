import type { RawEvents } from "./types"

// How many raw events the log keeps at the start and at the end.
export const RAW_KEEP = 3000

// Keeps the first `keep` events and the last `keep` events of a long list.
// WHY: the log must stay well under 5 MB, and the totals in the analysis
// already cover every event. The raw events are for a closer look at the
// start (first contact) and at the end (long writing, bug 301405).
export class RawKeeper<T> {
  total = 0
  private readonly head: T[] = []
  private tail: T[] = []

  constructor(private readonly keep: number = RAW_KEEP) {}

  push(item: T): void {
    this.total += 1
    if (this.head.length < this.keep) {
      this.head.push(item)
      return
    }
    this.tail.push(item)
    // Cut the tail only when it is twice too long, so a push stays cheap.
    if (this.tail.length > this.keep * 2) this.tail = this.tail.slice(-this.keep)
  }

  // `keep` can be smaller than the limit of the keeper, to make a log smaller.
  snapshot(keep: number = this.keep): RawEvents<T> {
    return { total: this.total, head: this.head.slice(0, keep), tail: keep === 0 ? [] : this.tail.slice(-keep) }
  }
}
