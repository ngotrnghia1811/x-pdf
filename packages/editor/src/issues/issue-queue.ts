// The reports that wait on this device for the hub (Q-A 2:10.3 line 5, Q-A 2:10.4 line 3).
//
// WHY a queue: a report must never be lost and never be sent twice.
// - A report goes into the store first. It leaves the store only after the hub
//   answered 200 or 201.
// - One flush runs at a time, so two triggers never send one report twice.
// - The hub also keeps one report for one id, so a repeat is harmless.
// - A report that the hub refuses for good (400 or 413) stays in the store with
//   a mark and is never sent again. The device never drops it.
// Pure code: the store, the send and the clock come in by the constructor.

export interface QueuedReport {
  id: string
  // The JSON body of the create route, with the picture as a PNG data address.
  body: Record<string, unknown>
  // The reason of the hub when it refused the report for good.
  refused?: string
}

export interface OutboxStore {
  put(report: QueuedReport): Promise<void>
  remove(id: string): Promise<void>
  all(): Promise<QueuedReport[]>
}

export type SendOutcome = { kind: "sent" } | { kind: "retry" } | { kind: "refused"; reason: string }

export type AddOutcome = "sent" | "waiting"

export class IssueQueue {
  private running: Promise<void> | null = null
  private again = false
  private listeners = new Set<() => void>()

  constructor(
    private readonly store: OutboxStore,
    private readonly send: (body: Record<string, unknown>) => Promise<SendOutcome>,
    private readonly log: (text: string) => void = () => undefined,
  ) {}

  onChange(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  // The reports that still wait for the hub.
  async waiting(): Promise<QueuedReport[]> {
    return (await this.store.all()).filter((report) => report.refused === undefined)
  }

  async refused(): Promise<QueuedReport[]> {
    return (await this.store.all()).filter((report) => report.refused !== undefined)
  }

  // Keeps the report, then tries to send it. The report is safe in the store
  // before the first try. Throws only when the store cannot keep it.
  async add(report: QueuedReport): Promise<AddOutcome> {
    await this.store.put(report)
    await this.flush()
    const left = await this.store.all()
    return left.some((item) => item.id === report.id) ? "waiting" : "sent"
  }

  // Sends every waiting report. A call during a run asks for one more run.
  flush(): Promise<void> {
    if (this.running) {
      this.again = true
      return this.running
    }
    const run = (async () => {
      do {
        this.again = false
        // WHY a catch: a store that fails here must not stop the next flush.
        // The report is still in the store.
        await this.flushOnce().catch((error: unknown) => this.log(`issue flush failed: ${error instanceof Error ? error.message : String(error)}`))
      } while (this.again)
    })().finally(() => {
      this.running = null
      for (const listener of this.listeners) listener()
    })
    this.running = run
    return run
  }

  private async flushOnce(): Promise<void> {
    for (const report of await this.waiting()) {
      let outcome: SendOutcome
      try {
        outcome = await this.send(report.body)
      } catch {
        outcome = { kind: "retry" }
      }
      if (outcome.kind === "retry") {
        // WHY stop: the hub is not reachable. The next reports fail the same way.
        return
      }
      if (outcome.kind === "sent") {
        await this.store.remove(report.id)
        continue
      }
      this.log(`issue ${report.id} refused: ${outcome.reason}`)
      await this.store.put({ ...report, refused: outcome.reason })
    }
  }
}
