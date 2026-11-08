// The client log: short lines about faults, sent to the hub (POST /log).
//
// WHY: a fault that only shows on an iPad, for example a page that does not
// render, leaves no trace that the user can read. The hub writes the lines to
// <hub data folder>/logs/client.log. The page never shows them.
//
// The lines hold no PDF text and no ink. They hold error messages, page
// numbers, canvas sizes and device facts.
//
// - Batches: one request every 5 s at most.
// - 200 lines an hour at most for this device.
// - Offline: up to 200 lines wait in memory and go out later.

export interface LogLine {
  t: number
  kind: string
  text: string
}

export const BATCH_MS = 5000
export const MAX_LINES_PER_HOUR = 200
export const MAX_WAITING = 200
const HOUR_MS = 3_600_000
const MAX_TEXT = 500
// The wait after a failed send doubles up to this.
const MAX_RETRY_MS = 60_000

export interface ClientLogOptions {
  now(): number
  // Calls `run` after `ms`. Returns the function that cancels the call.
  setTimer(run: () => void, ms: number): () => void
  // Sends one batch. True when the hub took it.
  send(device: string, lines: LogLine[]): Promise<boolean>
  device(): string
  // Facts that every line carries, for example the canvas total.
  context(): string
}

export class ClientLog {
  private waiting: LogLine[] = []
  private readonly added: number[] = []
  private cancelTimer: (() => void) | null = null
  private lastSend = Number.NEGATIVE_INFINITY
  private retryMs = BATCH_MS
  private sending = false
  private limitNoted = false

  constructor(private readonly options: ClientLogOptions) {}

  // Adds a line. Never throws.
  add(kind: string, text: string): void {
    const now = this.options.now()
    while (this.added.length > 0 && now - (this.added[0] as number) >= HOUR_MS) this.added.shift()
    if (this.added.length >= MAX_LINES_PER_HOUR) {
      if (!this.limitNoted) {
        this.limitNoted = true
        this.push({ t: now, kind: "log-limit", text: `more than ${MAX_LINES_PER_HOUR} lines in one hour, later lines are dropped` })
      }
      return
    }
    this.limitNoted = false
    this.added.push(now)
    let context = ""
    try {
      context = this.options.context()
    } catch {
      // A missing fact must not lose the line.
    }
    this.push({ t: now, kind, text: `${text}${context ? ` | ${context}` : ""}`.slice(0, MAX_TEXT) })
  }

  private push(line: LogLine): void {
    this.waiting.push(line)
    // WHY drop the oldest: the newest lines tell the most about the last fault.
    if (this.waiting.length > MAX_WAITING) this.waiting.splice(0, this.waiting.length - MAX_WAITING)
    this.schedule()
  }

  // The number of lines that wait for a send.
  get pending(): number {
    return this.waiting.length
  }

  private schedule(): void {
    if (this.cancelTimer || this.sending || this.waiting.length === 0) return
    const wait = Math.max(0, this.lastSend + this.retryMs - this.options.now())
    this.cancelTimer = this.options.setTimer(() => {
      this.cancelTimer = null
      void this.flush()
    }, wait)
  }

  // Sends the waiting lines now.
  async flush(): Promise<void> {
    if (this.sending || this.waiting.length === 0) return
    this.sending = true
    const batch = this.waiting
    this.waiting = []
    this.lastSend = this.options.now()
    let ok = false
    try {
      ok = await this.options.send(this.options.device(), batch)
    } catch {
      ok = false
    }
    this.sending = false
    if (ok) {
      this.retryMs = BATCH_MS
    } else {
      // WHY put them back in front: the hub or the network is not there. The
      // lines wait, and the next try comes later.
      this.waiting = [...batch, ...this.waiting].slice(-MAX_WAITING)
      this.retryMs = Math.min(MAX_RETRY_MS, this.retryMs * 2)
    }
    this.schedule()
  }
}
