import { describe, expect, it } from "vitest"
import { nearestWord, pageWords, selectedWords, wordAt } from "../src/search/select-words"
import type { TextItemLite } from "../src/search/page-text"

const lines: TextItemLite[] = [
  { str: "Hello world", hasEOL: true, transform: [10, 0, 0, 10, 20, 180], width: 110 },
  { str: "Next line", hasEOL: true, transform: [10, 0, 0, 10, 20, 160], width: 90 },
]

describe("PDF word selection", () => {
  it("snaps both endpoints and keeps line breaks, also backwards", () => {
    const words = pageWords(lines, [1, 0, 0, -1, 0, 200])
    expect(words.map((w) => w.text)).toEqual(["Hello", "world", "Next", "line"])
    expect(wordAt(words, 22, 15)).toBe(0)
    expect(nearestWord(words, 108, 38)).toBe(3)
    expect(selectedWords(words, 0, 3)?.text).toBe("Hello world\nNext line")
    expect(selectedWords(words, 3, 0)).toEqual(selectedWords(words, 0, 3))
    expect(selectedWords(words, 1, 2)?.boxes).toHaveLength(8)
  })
  it("joins the words of one line into one bar, and splits at line ends", () => {
    const words = pageWords(lines, [1, 0, 0, -1, 0, 200])
    const boxes = selectedWords(words, 0, 3)?.boxes ?? []
    expect(boxes).toHaveLength(8)
    const [x, , width] = boxes
    expect(x).toBeCloseTo(words[0]!.x)
    expect(x! + width!).toBeCloseTo(words[1]!.x + words[1]!.width)
  })
  it("splits a run by a font measure when one is given", () => {
    const item: TextItemLite = { str: "Wii mm", hasEOL: true, transform: [10, 0, 0, 10, 0, 100], width: 60 }
    const even = pageWords([item], [1, 0, 0, -1, 0, 200])
    // A wide "W" and narrow "i": the first word ends later than with equal widths.
    const measured = pageWords([item], [1, 0, 0, -1, 0, 200], (text) => [...text].reduce((sum, c) => sum + (c === "W" || c === "m" ? 3 : c === "i" ? 1 : 2), 0))
    expect(even[0]!.width).toBeCloseTo(30)
    // "Wii" measures 5 of the 13 units of "Wii mm".
    expect(measured[0]!.width).toBeCloseTo(60 * 5 / 13)
    expect(measured[1]!.x + measured[1]!.width).toBeCloseTo(60)
  })
  it("does not select from empty space or an image-only page", () => {
    const words = pageWords(lines, [1, 0, 0, -1, 0, 200])
    expect(wordAt(words, 170, 100, 3)).toBe(-1)
    expect(selectedWords(words, -1, 2)).toBeNull()
    expect(pageWords([], [1, 0, 0, 1, 0, 0])).toEqual([])
    expect(nearestWord([], 0, 0)).toBe(-1)
  })
  it("keeps Unicode words, punctuation and turned geometry", () => {
    const words = pageWords([{ str: " Xin chào, Nghĩa! ", hasEOL: true, transform: [10, 0, 0, 10, 20, 180], width: 170 }], [0, 1, 1, 0, 0, 0])
    expect(selectedWords(words, 0, 2)?.text).toBe("Xin chào, Nghĩa!")
    expect(words.every((w) => w.width > 0 && w.height > 0)).toBe(true)
  })
  it("handles seeded long text without dropping or repeating a word", () => {
    let seed = 731
    const next = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed }
    const tokens = Array.from({ length: 500 }, () => `w${next() % 10000}`)
    const words = pageWords([{ ...lines[0]!, str: tokens.join(" "), width: 10000 }], [1, 0, 0, -1, 0, 200])
    expect(selectedWords(words, 499, 0)?.text).toBe(tokens.join(" "))
  })
})
