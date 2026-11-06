import { describe, expect, it } from "vitest"
import { RawKeeper } from "../src/raw-keeper"
import { SAMPLE_CAP, addSample, describe as describeSamples, newSamples, quantile } from "../src/stats"

describe("quantile", () => {
  it("returns null for an empty list", () => {
    expect(quantile([], 0.5)).toBeNull()
  })
  it("interpolates between ranks", () => {
    expect(quantile([1, 2, 3, 4], 0.5)).toBe(2.5)
    expect(quantile([10, 20, 30, 40, 50], 0.95)).toBe(48)
    expect(quantile([7], 0.95)).toBe(7)
  })
})

describe("samples", () => {
  it("keeps exact n, min and max, and a bounded list", () => {
    const s = newSamples()
    for (let i = 1; i <= SAMPLE_CAP + 500; i++) addSample(s, i, () => 0.5)
    expect(s.n).toBe(SAMPLE_CAP + 500)
    expect(s.min).toBe(1)
    expect(s.max).toBe(SAMPLE_CAP + 500)
    expect(s.values.length).toBe(SAMPLE_CAP)
    expect(describeSamples(s)?.max).toBe(SAMPLE_CAP + 500)
  })
  it("ignores values that are not finite", () => {
    const s = newSamples()
    addSample(s, NaN)
    addSample(s, Infinity)
    expect(s.n).toBe(0)
    expect(describeSamples(s)).toBeNull()
  })
})

describe("RawKeeper", () => {
  it("keeps all events of a short list once", () => {
    const k = new RawKeeper<number>(3)
    for (let i = 1; i <= 5; i++) k.push(i)
    expect(k.snapshot()).toEqual({ total: 5, head: [1, 2, 3], tail: [4, 5] })
  })
  it("keeps the first and the last events of a long list", () => {
    const k = new RawKeeper<number>(3)
    for (let i = 1; i <= 100; i++) k.push(i)
    expect(k.snapshot()).toEqual({ total: 100, head: [1, 2, 3], tail: [98, 99, 100] })
  })
  it("makes a smaller snapshot on request", () => {
    const k = new RawKeeper<number>(3)
    for (let i = 1; i <= 100; i++) k.push(i)
    expect(k.snapshot(1)).toEqual({ total: 100, head: [1], tail: [100] })
    expect(k.snapshot(0)).toEqual({ total: 100, head: [], tail: [] })
  })
})
