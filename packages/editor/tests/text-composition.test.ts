import * as Y from "yjs"
import { describe, expect, it } from "vitest"
import { TextComposition } from "../src/ink/text-composition"

function fixture(value: string) {
  const doc = new Y.Doc()
  const text = doc.getText("t")
  text.insert(0, value)
  const composition = new TextComposition()
  composition.start(text, value)
  return { doc, text, composition }
}

describe("an IME candidate with concurrent edits", () => {
  it("keeps remote inserts on both sides of a local Vietnamese letter", () => {
    const { text, composition } = fixture("ab")
    text.insert(0, "REMOTE ")
    text.insert(text.length, " tail")
    composition.finish(text, "aáb")
    expect(text.toString()).toBe("REMOTE aáb tail")
  })
  it("keeps an insert inside the original range that the local edit replaces", () => {
    const { text, composition } = fixture("abcd")
    text.insert(2, "REMOTE")
    composition.finish(text, "á")
    expect(text.toString()).toBe("áREMOTE")
  })
  it("does not delete the next character when the original character was deleted remotely", () => {
    const { text, composition } = fixture("abc")
    text.delete(1, 1)
    text.insert(1, "REMOTE")
    composition.finish(text, "ac")
    expect(text.toString()).toBe("aREMOTEc")
  })
  it("does nothing when an IME candidate is cancelled", () => {
    const { text, composition } = fixture("abc")
    text.insert(0, "REMOTE")
    expect(composition.finish(text, "abc")).toBe(false)
    expect(text.toString()).toBe("REMOTEabc")
  })
  it("inserts into an empty Y.Text and handles emoji with UTF-16 indexes", () => {
    const empty = fixture("")
    empty.composition.finish(empty.text, "á")
    expect(empty.text.toString()).toBe("á")
    const { text, composition } = fixture("a😀b")
    text.insert(text.length, "REMOTE")
    composition.finish(text, "aáb")
    expect(text.toString()).toBe("aábREMOTE")
  })
  it("preserves seeded remote inserts at every boundary, also after remote deletes", () => {
    let seed = 914
    const next = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed }
    for (let run = 0; run < 100; run++) {
      const { text, composition } = fixture("abcdef")
      for (let i = 0; i < 8; i++) text.insert(next() % (text.length + 1), "X")
      const index = text.toString().indexOf("c")
      text.delete(index, 1)
      composition.finish(text, "á")
      expect(text.toString().replace("á", "")).toBe("XXXXXXXX")
    }
  })
})
