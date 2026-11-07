// The schedule of Keep ink copies (Q-A 12.5 line 5). Pure code, so a test can
// run it with fake timers.
//
// - A change of a PDF starts a wait of 5 seconds for that PDF. A new change
//   restarts the wait, so the copy is written 5 seconds after the last change.
// - One copy is written at a time. WHY: a copy builds a whole PDF. Two at
//   once would slow the drawing on the same screen.
// - A change while the copy of the same PDF is in the writing makes one more
//   run after it, so the copy never misses the last change.

export const COPY_DELAY_MS = 5000

export class CopyQueue {
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>()
  private readonly ready: string[] = []
  private readonly again = new Set<string>()
  private running: string | null = null
  private stopped = false

  constructor(
    private readonly write: (fileId: string) => Promise<void>,
    private readonly delayMs = COPY_DELAY_MS,
  ) {}

  // A PDF changed. Writes its copy `delayMs` after the last change.
  touch(fileId: string): void {
    if (this.stopped) return
    if (this.running === fileId) {
      this.again.add(fileId)
      return
    }
    const old = this.timers.get(fileId)
    if (old !== undefined) clearTimeout(old)
    this.timers.set(
      fileId,
      setTimeout(() => {
        this.timers.delete(fileId)
        this.enqueue(fileId)
      }, this.delayMs),
    )
  }

  // Writes the copies of these PDFs now, one at a time.
  now(fileIds: readonly string[]): void {
    if (this.stopped) return
    for (const fileId of fileIds) {
      const timer = this.timers.get(fileId)
      if (timer !== undefined) clearTimeout(timer)
      this.timers.delete(fileId)
      this.enqueue(fileId)
    }
  }

  // Drops every waiting copy. A copy in the writing ends by itself.
  clear(): void {
    for (const timer of this.timers.values()) clearTimeout(timer)
    this.timers.clear()
    this.ready.length = 0
    this.again.clear()
  }

  stop(): void {
    this.clear()
    this.stopped = true
  }

  // The count of PDFs that wait or run. A check reads it.
  get pending(): number {
    return this.timers.size + this.ready.length + (this.running === null ? 0 : 1)
  }

  private enqueue(fileId: string): void {
    if (this.running === fileId) {
      this.again.add(fileId)
      return
    }
    if (!this.ready.includes(fileId)) this.ready.push(fileId)
    this.pump()
  }

  private pump(): void {
    if (this.running !== null) return
    const fileId = this.ready.shift()
    if (fileId === undefined) return
    this.running = fileId
    void this.write(fileId)
      .catch(() => undefined)
      .finally(() => {
        this.running = null
        if (this.again.delete(fileId)) this.touch(fileId)
        this.pump()
      })
  }
}
