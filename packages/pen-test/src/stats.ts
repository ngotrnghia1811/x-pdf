// Small number helpers. Plain data, so the log file can hold them as JSON.

// A bounded list of numbers. WHY bounded: a long session sends thousands of
// events, and the log file must stay small. Up to `cap` values are kept. After
// that, each new value replaces a random old value (reservoir sampling), so the
// list stays a fair sample. `n`, `min` and `max` are always exact.
export interface Samples {
  n: number
  min: number
  max: number
  values: number[]
}

export const SAMPLE_CAP = 2000

export function newSamples(): Samples {
  return { n: 0, min: Infinity, max: -Infinity, values: [] }
}

export function addSample(samples: Samples, value: number, rand: () => number = Math.random): void {
  if (!Number.isFinite(value)) return
  // One decimal is enough for milliseconds and pixels, and it keeps the log small.
  const x = Math.round(value * 10) / 10
  samples.n += 1
  if (x < samples.min) samples.min = x
  if (x > samples.max) samples.max = x
  if (samples.values.length < SAMPLE_CAP) {
    samples.values.push(x)
    return
  }
  const slot = Math.floor(rand() * samples.n)
  if (slot < SAMPLE_CAP) samples.values[slot] = x
}

// Linear interpolation between the two nearest ranks. `q` is from 0 to 1.
export function quantile(values: readonly number[], q: number): number | null {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const position = (sorted.length - 1) * q
  const low = Math.floor(position)
  const high = Math.ceil(position)
  const lowValue = sorted[low] as number
  const highValue = sorted[high] as number
  return lowValue + (highValue - lowValue) * (position - low)
}

export interface Described {
  n: number
  min: number
  median: number
  p95: number
  max: number
}

export function describe(samples: Samples): Described | null {
  if (samples.n === 0) return null
  return {
    n: samples.n,
    min: samples.min,
    median: quantile(samples.values, 0.5) as number,
    p95: quantile(samples.values, 0.95) as number,
    max: samples.max,
  }
}
