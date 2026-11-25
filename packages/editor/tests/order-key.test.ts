import { describe, expect, it } from "vitest"
import { isOrderKey, orderBetween, orderSeries } from "../src/library/order-key"

describe("order key", () => {
  it("accepts base-62 keys that do not end in zero", () => {
    expect(isOrderKey("V")).toBe(true)
    expect(isOrderKey("0V")).toBe(true)
    expect(isOrderKey("")).toBe(false)
    expect(isOrderKey("V0")).toBe(false)
    expect(isOrderKey("a-b")).toBe(false)
    expect(isOrderKey(5)).toBe(false)
    expect(isOrderKey(null)).toBe(false)
    expect(isOrderKey("V".repeat(65))).toBe(false)
  })

  it("makes a first key, and keys at the start and at the end", () => {
    const first = orderBetween(null, null)
    expect(isOrderKey(first)).toBe(true)
    const before = orderBetween(null, first)
    const after = orderBetween(first, null)
    expect(before < first).toBe(true)
    expect(after > first).toBe(true)
    expect(isOrderKey(before)).toBe(true)
    expect(isOrderKey(after)).toBe(true)
  })

  it("refuses two keys in the wrong order", () => {
    expect(() => orderBetween("b", "a")).toThrow()
    expect(() => orderBetween("a", "a")).toThrow()
  })

  it("makes a key between two neighbors, also when they are next to each other", () => {
    for (const [a, b] of [["V", "W"], ["1", "2"], ["z", null], [null, "1"], ["V", "VV"], ["0V", "1"], ["Zz", "a"]] as const) {
      const key = orderBetween(a, b)
      expect(isOrderKey(key), `${a} ${b} -> ${key}`).toBe(true)
      if (a !== null) expect(key > a, `${a} < ${key}`).toBe(true)
      if (b !== null) expect(key < b, `${key} < ${b}`).toBe(true)
    }
  })

  it("keeps the order after many inserts at one place", () => {
    // WHY: a number key runs out after about 50 inserts at one place. A string key must not.
    // 300 keys, each before the one before.
    let high: string = orderBetween(null, null)
    for (let n = 0; n < 300; n++) {
      const key: string = orderBetween(null, high)
      expect(key < high).toBe(true)
      expect(key.length).toBeLessThanOrEqual(64)
      high = key
    }
    // 300 keys, each after the one before.
    let last: string = high
    for (let n = 0; n < 300; n++) {
      const key: string = orderBetween(last, null)
      expect(key > last).toBe(true)
      last = key
    }
  })

  it("keeps the order after random inserts", () => {
    let seed = 7
    const random = (): number => {
      seed = (seed * 1664525 + 1013904223) % 4294967296
      return seed / 4294967296
    }
    const keys: string[] = []
    for (let n = 0; n < 500; n++) {
      const at = Math.floor(random() * (keys.length + 1))
      const key = orderBetween(keys[at - 1] ?? null, keys[at] ?? null)
      keys.splice(at, 0, key)
    }
    expect([...keys].sort()).toEqual(keys)
    expect(new Set(keys).size).toBe(keys.length)
    expect(keys.every(isOrderKey)).toBe(true)
  })

  it("makes a series of keys that rise, with short keys", () => {
    const series = orderSeries(40)
    expect(series).toHaveLength(40)
    expect([...series].sort()).toEqual(series)
    expect(new Set(series).size).toBe(40)
    expect(Math.max(...series.map((key) => key.length))).toBeLessThanOrEqual(3)
    expect(orderSeries(0)).toEqual([])
    const inside = orderSeries(5, "V", "W")
    expect(inside.every((key) => key > "V" && key < "W")).toBe(true)
    expect([...inside].sort()).toEqual(inside)
  })
})
