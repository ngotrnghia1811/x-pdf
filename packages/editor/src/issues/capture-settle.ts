// The draw of the picture that waits until the pictures inside it have loaded (unit 4.12 part D,
// Q-A 2:12.6). Pure code. capture-area.ts gives it the real canvas and clock.
//
// WHY: html-to-image makes an SVG with a <foreignObject>. Each canvas of the page is an <img> with
// a data address inside it. WebKit loads and decodes these inner pictures AFTER the first draw of
// the SVG into a canvas. A draw at once shows a page with no PDF page and no ink. Chromium shows
// them at once. A draw 300 ms later shows them in WebKit (measured in Playwright WebKit, unit 4.12).
// The loop draws again and again until the picture stops changing.

// The wait between two draws.
export const SETTLE_STEP_MS = 150
// The picture must stay the same for this long. WHY 450 ms: three steps. The inner pictures of a page
// decode one after the other, so one quiet step is not enough on a slow iPad.
export const SETTLE_QUIET_MS = 450
// The longest wait. WHY: a picture that never settles must not block the report.
export const SETTLE_MAX_MS = 4000

// A 32-bit FNV-1a hash of the bytes of a small copy of the picture. A change of one byte changes it.
export function hashBytes(data: ArrayLike<number>): string {
  let hash = 0x811c9dc5
  for (let i = 0; i < data.length; i += 1) {
    hash ^= (data[i] as number) & 0xff
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(16)
}

export interface SettleOptions {
  // Draws the picture once and gives its hash.
  draw(): string
  wait(ms: number): Promise<void>
  now(): number
  stepMs?: number
  quietMs?: number
  maxMs?: number
}

export interface SettleResult {
  draws: number
  // True when the picture stayed the same for the quiet time. False when the longest wait ended it.
  settled: boolean
}

export async function drawSettled(options: SettleOptions): Promise<SettleResult> {
  const { draw, wait, now, stepMs = SETTLE_STEP_MS, quietMs = SETTLE_QUIET_MS, maxMs = SETTLE_MAX_MS } = options
  const started = now()
  let last = ""
  let changedAt = started
  let draws = 0
  for (;;) {
    const hash = draw()
    draws += 1
    const at = now()
    if (hash !== last) {
      last = hash
      changedAt = at
    }
    if (at - changedAt >= quietMs) return { draws, settled: true }
    if (at - started >= maxMs) return { draws, settled: false }
    await wait(stepMs)
  }
}
