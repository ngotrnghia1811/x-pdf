// The retry rule for a store that refused a write (unit 4.10 line 0, Q-A 2:8.2).
//
// WHY: on the iPad mini 5 the browser refused writes of y-indexeddb with
// "ConstraintError: Error storing new key generator value in database", while
// the page went to the background. The library does not look at the result of
// its write. A refused update then stays in memory only. This rule keeps the
// Yjs document in memory as the source of truth. It writes the full state
// again until one write works.
//
// - A failed write marks the store as dirty.
// - A retry writes the full state of the document.
// - A retry runs at once when the page hides or shows again.
// - While the page shows, a failed retry waits longer each time (0.5 s to 30 s).
// - While the page hides, a failed retry waits for the next show.

export const FIRST_RETRY_MS = 500
export const MAX_RETRY_MS = 30_000

export interface WriteGuardOptions {
  // The name of the database, for the log lines.
  name: string
  visible(): boolean
  // Writes the full state of the document. Rejects when the write fails.
  writeState(): Promise<void>
  // One short line. The line holds no page content.
  log(text: string): void
  // Calls `run` after `ms`. Returns the function that cancels the call.
  setTimer(run: () => void, ms: number): () => void
}

export function errorName(error: unknown): string {
  if (error instanceof Error) return error.name
  if (typeof error === "object" && error !== null && "name" in error) return String((error as { name: unknown }).name)
  return String(error)
}

export class WriteGuard {
  // Failed writes since the last good retry.
  private failures = 0
  // All failed writes. A retry that starts before a new failure cannot cover it.
  private total = 0
  private waitMs = FIRST_RETRY_MS
  private cancelTimer: (() => void) | null = null
  private running: Promise<boolean> | null = null
  private cleanListeners: (() => void)[] = []

  constructor(private readonly options: WriteGuardOptions) {}

  get dirty(): boolean {
    return this.failures > 0
  }

  // A write of the library failed. `error` is the error name.
  failed(error: string): void {
    this.total++
    // WHY one line for each run of failures: a dead connection fails on each stroke.
    if (this.failures === 0) this.options.log(`${this.options.name} write failed: ${error}`)
    this.failures++
    if (!this.running) this.schedule()
  }

  // The page shows again. Try at once.
  shown(): void {
    this.waitMs = FIRST_RETRY_MS
    if (this.dirty) void this.run()
  }

  // The page goes to the background. Try at once, because it can freeze soon.
  hidden(): void {
    if (this.dirty) void this.run()
  }

  // Tries now. True when no update is missing from the store.
  flush(): Promise<boolean> {
    return this.dirty ? this.run() : Promise.resolve(true)
  }

  // Calls `listener` once, when the store is clean again.
  whenClean(listener: () => void): void {
    if (!this.dirty) listener()
    else this.cleanListeners.push(listener)
  }

  // Stops the timer. The next failure starts it again.
  stop(): void {
    this.cancelTimer?.()
    this.cancelTimer = null
  }

  private schedule(): void {
    if (this.cancelTimer) return
    this.cancelTimer = this.options.setTimer(() => {
      this.cancelTimer = null
      void this.run()
    }, this.waitMs)
  }

  private run(): Promise<boolean> {
    if (this.running) return this.running
    this.stop()
    this.running = this.attempt().finally(() => {
      this.running = null
    })
    return this.running
  }

  private async attempt(): Promise<boolean> {
    const seen = this.total
    const count = this.failures
    try {
      await this.options.writeState()
    } catch (error) {
      this.options.log(`${this.options.name} retry failed: ${errorName(error)}`)
      this.waitMs = Math.min(MAX_RETRY_MS, this.waitMs * 2)
      // WHY not while hidden: the browser can refuse every write then. The next show tries again.
      if (this.options.visible()) this.schedule()
      return false
    }
    if (seen !== this.total) {
      // WHY: a write failed while this one ran. Its update can miss in the state that this one wrote.
      this.waitMs = FIRST_RETRY_MS
      this.schedule()
      return false
    }
    this.options.log(`${this.options.name} retry ok after ${count} failed write${count === 1 ? "" : "s"}`)
    this.failures = 0
    this.waitMs = FIRST_RETRY_MS
    const listeners = this.cleanListeners
    this.cleanListeners = []
    for (const listener of listeners) listener()
    return true
  }
}
