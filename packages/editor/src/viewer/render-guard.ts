// The time limit of a page render, and the limit of worker restarts. Pure code.
//
// WHY: on an iPad, Safari can stop or starve the pdf.js worker under memory
// pressure. A render then never ends, and every page that needs a new render
// stays empty. A limit turns the hang into an error that the page can show,
// log and repair.

// A render that takes longer than this is a hang (the brief for unit 3.1).
export const RENDER_TIMEOUT_MS = 8000
// The most worker restarts in one window. WHY: a PDF that always hangs must
// not restart the worker all the time.
export const MAX_RESTARTS = 3
export const RESTART_WINDOW_MS = 60_000

export class RenderTimeout extends Error {
  constructor(readonly ms: number) {
    super(`the page took more than ${Math.round(ms / 1000)} s to render`)
    this.name = "RenderTimeout"
  }
}

export interface Timers {
  // Calls `run` after `ms`. Returns the function that cancels the call.
  setTimer(run: () => void, ms: number): () => void
}

export const REAL_TIMERS: Timers = {
  setTimer(run, ms) {
    const id = setTimeout(run, ms)
    return () => clearTimeout(id)
  },
}

// Settles like `work`, or rejects with RenderTimeout after `ms`. The work is
// not stopped here: the caller cancels it when it gets the timeout.
export function guardRender<T>(work: Promise<T>, ms: number, timers: Timers): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const cancel = timers.setTimer(() => reject(new RenderTimeout(ms)), ms)
    work.then(
      (value) => {
        cancel()
        resolve(value)
      },
      (error: unknown) => {
        cancel()
        reject(error)
      },
    )
  })
}

// Allows at most `max` restarts in a sliding window of `windowMs`.
export class RestartLimit {
  private readonly times: number[] = []

  constructor(
    private readonly max: number,
    private readonly windowMs: number,
    private readonly now: () => number,
  ) {}

  allow(): boolean {
    const now = this.now()
    while (this.times.length > 0 && now - (this.times[0] as number) >= this.windowMs) this.times.shift()
    if (this.times.length >= this.max) return false
    this.times.push(now)
    return true
  }
}

// An error that says the pdf.js worker is gone. WHY a word list: pdf.js has
// no error class for it. The messages come from its worker transport.
export function isWorkerFailure(error: unknown): boolean {
  const text = error instanceof Error ? `${error.name} ${error.message}` : String(error)
  return /worker|transport destroyed|document was destroyed/i.test(text)
}
