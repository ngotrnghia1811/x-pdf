import { describe, expect, it } from "vitest"
import { diffText, mapIndex } from "../src/ink/text-diff"
import { LINE_HEIGHT, advanceOf, textHeight, textWidth, wrapText } from "../src/ink/text-layout"

describe("text width", () => {
  it("uses the advance widths of the font", () => {
    expect(advanceOf(0x61)).toBeCloseTo(0.561, 3)
    expect(textWidth("aa", 10)).toBeCloseTo(11.22, 2)
  })

  it("knows the Vietnamese letters", () => {
    // WHY: ộ has the width of o in Noto Sans.
    expect(advanceOf(0x1ed9)).toBeCloseTo(advanceOf(0x6f), 3)
    expect(advanceOf(0x1ea0)).toBeGreaterThan(0.3)
    expect(advanceOf(0x20ab)).toBeGreaterThan(0.3)
  })

  it("takes a middle width for a letter that the font lacks", () => {
    expect(advanceOf(0x4e2d)).toBeCloseTo(0.6, 3)
  })
})

describe("wrap text", () => {
  it("keeps a short line whole", () => {
    expect(wrapText("Hello world", 14, 500).map((l) => l.text)).toEqual(["Hello world"])
  })

  it("breaks at the spaces when the line is too wide", () => {
    const lines = wrapText("the quick brown fox jumps over the lazy dog", 14, 100).map((l) => l.text)
    expect(lines.length).toBeGreaterThan(2)
    expect(lines.join(" ")).toBe("the quick brown fox jumps over the lazy dog")
    for (const line of wrapText("the quick brown fox jumps over the lazy dog", 14, 100)) expect(line.width).toBeLessThanOrEqual(100.0001)
  })

  it("ends a line at a new line character and keeps empty lines", () => {
    expect(wrapText("one\n\ntwo", 14, 500).map((l) => l.text)).toEqual(["one", "", "two"])
    expect(wrapText("", 14, 500).map((l) => l.text)).toEqual([""])
  })

  it("breaks a word that is wider than the box by character", () => {
    const lines = wrapText("abcdefghijklmnopqrstuvwxyz", 14, 40)
    expect(lines.length).toBeGreaterThan(3)
    expect(lines.map((l) => l.text).join("")).toBe("abcdefghijklmnopqrstuvwxyz")
    for (const line of lines) expect(line.width).toBeLessThanOrEqual(40.0001)
  })

  it("puts one character on a line when the box is narrower than a character", () => {
    expect(wrapText("abc", 14, 1).map((l) => l.text)).toEqual(["a", "b", "c"])
  })

  it("breaks after a hyphen but not before a digit", () => {
    const wide = textWidth("known", 14) + 1
    expect(wrapText("well-known", 14, wide).map((l) => l.text)).toEqual(["well-", "known"])
    // WHY: "a-" would fit, but the break before a digit is not allowed.
    const lines = wrapText("a-1234567", 14, textWidth("a-1234", 14)).map((l) => l.text)
    expect(lines[0]).not.toBe("a-")
  })

  it("lets the spaces at the end of a line hang", () => {
    const lines = wrapText("aaa bbb", 14, textWidth("bbb", 14) + 0.5)
    expect(lines.map((l) => l.text)).toEqual(["aaa", "bbb"])
    expect(lines[0]?.width).toBeCloseTo(textWidth("aaa", 14), 5)
  })

  it("wraps Vietnamese text the same for composed and decomposed letters", () => {
    const composed = "Xin chào, Nghĩa. Hôm nay trời đẹp quá, mình đi dạo nhé."
    const decomposed = composed.normalize("NFD")
    expect(wrapText(decomposed, 14, 120).map((l) => l.text)).toEqual(wrapText(composed, 14, 120).map((l) => l.text))
  })

  it("gives a height of one line for an empty box", () => {
    expect(textHeight(0, 10)).toBeCloseTo(LINE_HEIGHT * 10, 6)
    expect(textHeight(3, 10)).toBeCloseTo(LINE_HEIGHT * 30, 6)
  })
})

describe("text diff", () => {
  it("gives null for the same text", () => {
    expect(diffText("abc", "abc")).toBeNull()
  })

  it("finds an insert, a delete and a replace", () => {
    expect(diffText("abc", "abXc")).toEqual({ index: 2, remove: 0, insert: "X" })
    expect(diffText("abXc", "abc")).toEqual({ index: 2, remove: 1, insert: "" })
    expect(diffText("abcd", "aZd")).toEqual({ index: 1, remove: 2, insert: "Z" })
    expect(diffText("", "hi")).toEqual({ index: 0, remove: 0, insert: "hi" })
  })

  it("never cuts a surrogate pair", () => {
    const edit = diffText("a😀b", "a😁b")
    expect(edit).toEqual({ index: 1, remove: 2, insert: "😁" })
  })

  it("maps a caret through an edit", () => {
    const edit = { index: 2, remove: 1, insert: "XY" }
    expect(mapIndex(1, edit)).toBe(1)
    expect(mapIndex(2, edit)).toBe(2)
    expect(mapIndex(3, edit)).toBe(4)
    expect(mapIndex(10, edit)).toBe(11)
    expect(mapIndex(2, { index: 0, remove: 5, insert: "" })).toBe(0)
  })
})
