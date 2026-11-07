// The time of the last ink change of each PDF, for the date in the file list
// (Q-A 7.5). Pure code: the clock and the timer come from the caller.
//
// WHY a limit of one write per 60 s per PDF on each device: each write goes
// into the library document, and a Yjs document never shrinks. A write per
// stroke would make it grow with every line. The last change in a window is
// written at the end of the window, so the date is never more than 60 s old.

export const CHANGE_WRITE_MS = 60_000

export interface StampClock {
  now(): number
  // Runs `run` after `ms`. Returns a function that stops it.
  later(ms: number, run: () => void): () => void
}

interface FileStamp {
  lastWrite: number
  pending: number | null
  stopTimer: (() => void) | null
}

export class ChangeStamp {
  private readonly stamps = new Map<string, FileStamp>()

  constructor(
    private readonly write: (fileId: string, time: number) => void,
    private readonly clock: StampClock,
    private readonly intervalMs = CHANGE_WRITE_MS,
  ) {}

  // A local ink change of the PDF now.
  record(fileId: string): void {
    const now = this.clock.now()
    const stamp = this.stamps.get(fileId)
    if (!stamp || now - stamp.lastWrite >= this.intervalMs) {
      stamp?.stopTimer?.()
      this.stamps.set(fileId, { lastWrite: now, pending: null, stopTimer: null })
      this.write(fileId, now)
      return
    }
    stamp.pending = now
    if (stamp.stopTimer) return
    stamp.stopTimer = this.clock.later(stamp.lastWrite + this.intervalMs - now, () => {
      stamp.stopTimer = null
      this.flush(fileId)
    })
  }

  // The end of a window: the last change in it is written.
  private flush(fileId: string): void {
    const stamp = this.stamps.get(fileId)
    if (!stamp || stamp.pending === null) return
    const time = stamp.pending
    stamp.pending = null
    stamp.lastWrite = this.clock.now()
    this.write(fileId, time)
  }
}
