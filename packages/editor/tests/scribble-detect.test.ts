import { describe, expect, it } from "vitest"
import { pointInLoop } from "../src/ink/lasso-select"
import { detectScribble, MIN_REVERSALS } from "../src/ink/scribble-detect"
import {
  CAPITAL_M,
  CAPITAL_N,
  CAPITAL_Z,
  E_LETTER,
  L_LETTER,
  M_LETTER,
  N_LETTER,
  SCALE,
  SEEDS,
  U_LETTER,
  W_LETTER,
  WORD,
  ZOOMED,
  big,
  coil,
  curve,
  degrees,
  loops,
  oval,
  polyline,
  random,
  scribble,
  spiral,
  toPage,
  trace,
  type P,
} from "./hand-paths"

const WIDTH = 3
const detect = (points: number[], scale = SCALE): ReturnType<typeof detectScribble> => detectScribble(points, scale, WIDTH)

// The angle of a result against the expected angle. The axis has no direction,
// so 0 and 180 degrees are the same.
function axisError(found: number, expected: number): number {
  return Math.abs(Math.sin(found - degrees(expected)))
}

describe("detectScribble: what it accepts", () => {
  // [name, passes, extent px, band px]. The extent is the length of the scribble.
  const SIZES: [string, number, number, number][] = [
    ["over one short word", 5, 70, 18],
    ["over a word", 6, 110, 28],
    ["over a line", 8, 320, 70],
    ["with only 3 reversals", MIN_REVERSALS + 1, 120, 30],
    ["with many passes", 9, 140, 36],
  ]

  it("finds a scribble in any direction and at any size", () => {
    for (const seed of SEEDS) {
      for (const [name, passes, extent, band] of SIZES) {
        for (const angle of [0, 30, 60, 90, 120, 150, 180]) {
          const found = detect(scribble(seed, { passes, extent, band, angle }))
          expect(found, `${name} seed ${seed} angle ${angle}`).not.toBeNull()
          expect(found?.reversals as number, `${name} reversals`).toBeGreaterThanOrEqual(MIN_REVERSALS)
          expect(axisError(found?.angle as number, angle), `${name} seed ${seed} axis ${angle}`).toBeLessThan(0.3)
        }
      }
    }
  })

  it("finds the same scribble at 3 times zoom", () => {
    for (const seed of SEEDS) {
      for (const [name, passes, extent, band] of SIZES) {
        for (const angle of [0, 45, 90, 135]) {
          const points = scribble(seed, { passes, extent, band, angle, scale: ZOOMED })
          expect(detect(points, ZOOMED), `${name} seed ${seed} angle ${angle} at 3x`).not.toBeNull()
        }
      }
    }
  })

  it("finds a fast scribble with loops at the ends", () => {
    for (const seed of SEEDS) {
      for (const angle of [0, 20, 90, 160]) {
        expect(detect(scribble(seed, { passes: 6, extent: 130, band: 30, angle, round: true })), `round seed ${seed} angle ${angle}`).not.toBeNull()
      }
    }
  })

  it("finds a flat coil on one place", () => {
    for (const seed of SEEDS) {
      for (const angle of [0, 90, 35]) {
        expect(detect(coil(seed, 110, 24, 4, angle)), `coil seed ${seed} angle ${angle}`).not.toBeNull()
      }
    }
  })

  it("finds a dense up and down scribble in a narrow band", () => {
    // WHY: it looks like a scribble, so it counts. The user can undo it.
    for (const seed of SEEDS) {
      const rand = random(seed)
      const poly: P[] = []
      for (let k = 0; k < 14; k++) poly.push({ x: k * 1.2, y: k % 2 === 0 ? 0 : 60 * (0.85 + 0.15 * rand()) })
      expect(detect(toPage(trace(poly, rand, 1, 4), SCALE)), `dense vertical ${seed}`).not.toBeNull()
    }
  })

  it("gives an area that holds the whole scribble", () => {
    for (const seed of SEEDS) {
      const points = scribble(seed, { passes: 6, extent: 110, band: 28, angle: 20 })
      const found = detect(points)
      expect(found).not.toBeNull()
      const area = (found as NonNullable<typeof found>).area
      expect(area.length).toBeGreaterThanOrEqual(6)
      // The hull holds every point. A point on the hull edge counts as inside.
      for (let i = 0; i + 1 < points.length; i += 2) {
        expect(pointInLoop(area, points[i] as number, points[i + 1] as number), `point ${i / 2} seed ${seed}`).toBe(true)
      }
    }
  })

  it("grows the area by half the line width", () => {
    const points = scribble(2, { passes: 6, extent: 110, band: 28 })
    const thin = detectScribble(points, SCALE, 0.001)
    const thick = detectScribble(points, SCALE, 20)
    expect(thin).not.toBeNull()
    expect(thick).not.toBeNull()
    const span = (list: number[]): number => Math.max(...list.filter((_, i) => i % 2 === 0)) - Math.min(...list.filter((_, i) => i % 2 === 0))
    // 10 units on each side, less the cut corners of the 8 sided ring.
    const grown = span((thick as NonNullable<typeof thick>).area) - span((thin as NonNullable<typeof thin>).area)
    expect(grown).toBeGreaterThan(18)
    expect(grown).toBeLessThan(21)
  })
})

describe("detectScribble: what it refuses", () => {
  it("refuses the letters m, w, n, u, e and l", () => {
    for (const seed of SEEDS) {
      expect(detect(curve(M_LETTER, seed)), `m ${seed}`).toBeNull()
      expect(detect(curve(W_LETTER, seed)), `w ${seed}`).toBeNull()
      expect(detect(curve(N_LETTER, seed)), `n ${seed}`).toBeNull()
      expect(detect(curve(U_LETTER, seed)), `u ${seed}`).toBeNull()
      expect(detect(curve(E_LETTER, seed)), `e ${seed}`).toBeNull()
      expect(detect(curve(L_LETTER, seed)), `l ${seed}`).toBeNull()
    }
  })

  it("refuses large letters and capital letters with several turns", () => {
    for (const seed of SEEDS) {
      expect(detect(curve(big(M_LETTER, 4), seed)), `big m ${seed}`).toBeNull()
      expect(detect(curve(big(W_LETTER, 4), seed)), `big w ${seed}`).toBeNull()
      expect(detect(curve(big(N_LETTER, 4), seed)), `big n ${seed}`).toBeNull()
      expect(detect(curve(CAPITAL_M, seed)), `M ${seed}`).toBeNull()
      expect(detect(curve(CAPITAL_N, seed)), `N ${seed}`).toBeNull()
      expect(detect(curve(CAPITAL_Z, seed)), `Z ${seed}`).toBeNull()
      expect(detect(polyline(CAPITAL_M, seed)), `sharp M ${seed}`).toBeNull()
      expect(
        detect(
          polyline(
            [
              [100, 96],
              [105, 120],
              [111, 96],
              [117, 120],
              [124, 96],
            ],
            seed,
          ),
        ),
        `sharp w ${seed}`,
      ).toBeNull()
    }
  })

  it("refuses a cursive word and rows of cursive loops", () => {
    for (const seed of SEEDS) {
      expect(detect(curve(WORD, seed)), `word ${seed}`).toBeNull()
      expect(detect(curve(big(WORD, 2), seed)), `big word ${seed}`).toBeNull()
      expect(detect(loops(seed, 4, 9, 22)), `eeee ${seed}`).toBeNull()
      expect(detect(loops(seed, 3, 7, 16, 2.2)), `lll ${seed}`).toBeNull()
      expect(detect(loops(seed, 6, 10, 30)), `six loops ${seed}`).toBeNull()
    }
  })

  it("refuses a zigzag with 2 reversals and an out and back stroke", () => {
    for (const seed of SEEDS) {
      expect(detect(scribble(seed, { passes: 3, extent: 120, band: 20 })), `3 passes ${seed}`).toBeNull()
      expect(detect(scribble(seed, { passes: 2, extent: 120, band: 10 })), `2 passes ${seed}`).toBeNull()
      expect(detect(scribble(seed, { passes: 1, extent: 120, band: 0 })), `1 pass ${seed}`).toBeNull()
      expect(detect(scribble(seed, { passes: 3, extent: 300, band: 60, angle: 90 })), `big 3 passes ${seed}`).toBeNull()
    }
  })

  it("refuses a scribble that is too short to be a scribble", () => {
    for (const seed of SEEDS) {
      expect(detect(scribble(seed, { passes: 6, extent: 20, band: 5 })), `short ${seed}`).toBeNull()
      expect(detect(scribble(seed, { passes: 8, extent: 30, band: 6 })), `short ${seed}`).toBeNull()
    }
  })

  it("refuses a scribble with a wide band", () => {
    // WHY: a band as wide as half the length is an area, not a scribble.
    for (const seed of SEEDS) {
      expect(detect(scribble(seed, { passes: 6, extent: 120, band: 80 })), `wide ${seed}`).toBeNull()
      expect(detect(scribble(seed, { passes: 8, extent: 100, band: 100, angle: 40 })), `square ${seed}`).toBeNull()
    }
  })

  it("refuses a spiral, a circle, an oval, a box, a line and a check mark", () => {
    for (const seed of SEEDS) {
      expect(detect(spiral(seed, 3, 4, 40)), `spiral ${seed}`).toBeNull()
      expect(detect(spiral(seed, 5, 3, 25)), `tight spiral ${seed}`).toBeNull()
      expect(detect(oval(seed, 40, 40, 1.1)), `circle ${seed}`).toBeNull()
      expect(detect(oval(seed, 60, 20, 1.05)), `oval ${seed}`).toBeNull()
      expect(detect(oval(seed, 40, 25, 3)), `three loops ${seed}`).toBeNull()
      expect(
        detect(
          polyline(
            [
              [100, 100],
              [220, 100],
              [220, 170],
              [100, 170],
              [100, 100],
            ],
            seed,
          ),
        ),
        `box ${seed}`,
      ).toBeNull()
      expect(
        detect(
          polyline(
            [
              [100, 130],
              [120, 160],
              [190, 80],
            ],
            seed,
          ),
        ),
        `check ${seed}`,
      ).toBeNull()
      expect(
        detect(
          polyline(
            [
              [100, 100],
              [260, 110],
            ],
            seed,
          ),
        ),
        `line ${seed}`,
      ).toBeNull()
    }
  })

  it("refuses hatching that moves across the paper", () => {
    // WHY (Q-A 24.3 line 8): shading must stay. One stroke that goes up and down
    // while it moves forward is hatching, not a scribble.
    for (const seed of SEEDS) {
      const rand = random(seed)
      const forward: P[] = []
      for (let k = 0; k < 10; k++) forward.push({ x: k * 10, y: k % 2 === 0 ? 0 : 40 })
      expect(detect(toPage(trace(forward, rand, 1, 4), SCALE)), `forward up and down ${seed}`).toBeNull()
      const wide: P[] = []
      for (let k = 0; k < 9; k++) wide.push({ x: k % 2 === 0 ? 0 : 100, y: k * 10 })
      expect(detect(toPage(trace(wide, rand, 1, 4), SCALE)), `wide area hatching ${seed}`).toBeNull()
      const slanted: P[] = []
      for (let k = 0; k < 12; k++) slanted.push({ x: k * 6 + (k % 2 === 0 ? 0 : 30), y: k % 2 === 0 ? 0 : 30 })
      expect(detect(toPage(trace(slanted, rand, 1, 4), SCALE, 20)), `slanted hatching ${seed}`).toBeNull()
      const sawtooth: P[] = []
      for (let k = 0; k < 16; k++) sawtooth.push({ x: k * 10, y: k % 2 === 0 ? 0 : 24 })
      expect(detect(toPage(trace(sawtooth, rand, 1, 4), SCALE)), `saw tooth ${seed}`).toBeNull()
    }
  })

  it("refuses a dot, a tremor and a stroke with too few points", () => {
    for (const seed of SEEDS) {
      const rand = random(seed)
      const dot: number[] = []
      for (let i = 0; i < 30; i++) dot.push(200 + (rand() - 0.5) * 1.5, 300 + (rand() - 0.5) * 1.5)
      expect(detect(dot), `dot ${seed}`).toBeNull()
      expect(detect([100, 100, 120, 100, 100, 100, 120, 100]), `4 points ${seed}`).toBeNull()
    }
    expect(detect([])).toBeNull()
  })

  it("refuses a bad scale", () => {
    const points = scribble(1, { passes: 6, extent: 110, band: 28 })
    expect(detectScribble(points, 0, WIDTH)).toBeNull()
    expect(detectScribble(points, -1, WIDTH)).toBeNull()
  })
})

describe("detectScribble: time", () => {
  it("reads a stroke of 2,000 points in under 5 ms", () => {
    // A scribble of 12 passes at the pen rate, and a cursive word of the same size.
    const poly: P[] = []
    for (let k = 0; k <= 12; k++) poly.push({ x: k % 2 === 0 ? 0 : 400, y: k * 6 })
    const long = toPage(trace(poly, random(5), 1, 400 / (2000 / 12)), SCALE)
    expect(long.length / 2).toBeGreaterThan(1900)
    const word = curve(big(WORD, 6), 3)
    for (const points of [long, word, long.slice(0, 600)]) {
      detect(points)
      const runs = 20
      const start = performance.now()
      for (let i = 0; i < runs; i++) detect(points)
      const each = (performance.now() - start) / runs
      expect(each).toBeLessThan(5)
    }
  })
})
