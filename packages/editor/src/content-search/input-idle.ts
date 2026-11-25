// A quiet moment for the reader of the content search (unit 4.13 part 3, Q-A 2:18.3).
// WHY: the reader must not block the list or the pen. It reads only when the user has not touched the
// screen for a short time, and not while the page is hidden. Pure code. The page gives the clock.

// The time without input that counts as quiet.
export const QUIET_MS = 1000
// How often a waiting reader looks again.
export const QUIET_POLL_MS = 250

export interface IdleClock {
  now(): number
  wait(ms: number): Promise<void>
  hidden(): boolean
}

export interface InputIdle {
  // The page calls this on each pointer, key or wheel event.
  touch(): void
  // Resolves at the first quiet moment.
  idle(): Promise<void>
}

export function inputIdle(clock: IdleClock): InputIdle {
  let last = Number.NEGATIVE_INFINITY
  return {
    touch: () => {
      last = clock.now()
    },
    idle: async () => {
      while (clock.hidden() || clock.now() - last < QUIET_MS) await clock.wait(QUIET_POLL_MS)
    },
  }
}
