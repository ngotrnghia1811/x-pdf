import { describe, expect, it } from "vitest"
import * as Y from "yjs"
import { MAX_PINS, START_PINS, addPin, cleanColor, readPins, removePin } from "../src/app/pins"
import { COLOR_GRID, HIGHLIGHTER_COLORS, PEN_COLORS, colorName } from "../src/app/presets"
import { Library } from "../src/library/library-model"

// Unit 1.6: the pinned colors of the toolbar.

function exchange(a: Y.Doc, b: Y.Doc): void {
  Y.applyUpdate(a, Y.encodeStateAsUpdate(b), "remote")
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a), "remote")
}

describe("colors", () => {
  it("cleans a color to small letters and refuses anything else", () => {
    expect(cleanColor("#1F4FBF")).toBe("#1f4fbf")
    for (const bad of ["red", "#fff", "#12345", "#1234567", "1f4fbf", "", null, 5, undefined]) expect(cleanColor(bad)).toBeNull()
  })

  it("has a grid of 24 distinct, named colors", () => {
    expect(COLOR_GRID).toHaveLength(24)
    expect(new Set(COLOR_GRID.map((c) => c.color)).size).toBe(24)
    for (const swatch of COLOR_GRID) {
      expect(cleanColor(swatch.color)).toBe(swatch.color)
      expect(colorName(swatch.color)).toBe(swatch.name)
    }
    expect(colorName("#123456")).toBe("#123456")
  })
})

describe("pins", () => {
  it("starts with the old pen and highlighter colors", () => {
    expect(START_PINS.pen).toEqual(PEN_COLORS.map((c) => c.color))
    expect(START_PINS.highlighter).toEqual(HIGHLIGHTER_COLORS.map((c) => c.color))
    expect(START_PINS.pen).toHaveLength(6)
    expect(START_PINS.highlighter).toHaveLength(3)
  })

  it("gives the start pins for a value that was never saved", () => {
    expect(readPins(undefined, "pen")).toEqual([...START_PINS.pen])
    expect(readPins("nope", "highlighter")).toEqual([...START_PINS.highlighter])
  })

  it("keeps a saved list, also an empty one, and cleans it", () => {
    expect(readPins([], "pen")).toEqual([])
    expect(readPins(["#AA0000", "#aa0000", "bad", 4, "#00bb00"], "pen")).toEqual(["#aa0000", "#00bb00"])
    const many = Array.from({ length: 20 }, (_v, i) => `#0000${i.toString(16).padStart(2, "0")}`)
    expect(readPins(many, "pen")).toHaveLength(MAX_PINS)
  })

  it("adds a pin at the end, says it is pinned already and stops at 12", () => {
    let pins: string[] = []
    for (let i = 0; i < MAX_PINS; i++) {
      const color = `#0000${i.toString(16).padStart(2, "0")}`
      const next = addPin(pins, color)
      expect(next.result).toBe("added")
      pins = next.pins
    }
    expect(pins).toHaveLength(12)
    expect(addPin(pins, "#ffffff")).toEqual({ pins, result: "full" })
    expect(addPin(pins, pins[3] as string).result).toBe("pinned")
  })

  it("removes one pin and keeps the order", () => {
    expect(removePin(["#111111", "#222222", "#333333"], "#222222")).toEqual(["#111111", "#333333"])
    expect(removePin(["#111111"], "#999999")).toEqual(["#111111"])
  })
})

describe("pins in the library", () => {
  it("gives the start pins and writes nothing", () => {
    const doc = new Y.Doc()
    const before = Y.encodeStateVector(doc)
    const library = new Library(doc)
    expect(library.pins("pen")).toEqual([...START_PINS.pen])
    expect(library.pins("highlighter")).toEqual([...START_PINS.highlighter])
    expect(Y.encodeStateVector(doc)).toEqual(before)
  })

  it("gives an old library the start pins once, then keeps the user's list", () => {
    const old = new Y.Doc()
    old.getMap("files")
    old.getMap("groups")
    const library = new Library(old)
    expect(library.pins("pen")).toHaveLength(6)
    library.setPins("pen", ["#112233"])
    expect(library.pins("pen")).toEqual(["#112233"])
    // The user removes all pins. The list stays empty and the start pins do not return.
    library.setPins("pen", [])
    expect(library.pins("pen")).toEqual([])
    expect(library.pins("highlighter")).toEqual([...START_PINS.highlighter])
  })

  it("syncs a pin and a removal between two devices", () => {
    const a = new Library(new Y.Doc())
    const b = new Library(new Y.Doc())
    exchange(a.doc, b.doc)
    let seen = 0
    const stop = b.onPinsChange(() => (seen += 1))
    a.setPins("pen", addPin(a.pins("pen"), "#abcdef").pins)
    exchange(a.doc, b.doc)
    expect(b.pins("pen")).toEqual([...START_PINS.pen, "#abcdef"])
    expect(seen).toBeGreaterThan(0)
    b.setPins("pen", removePin(b.pins("pen"), START_PINS.pen[0] as string))
    exchange(a.doc, b.doc)
    expect(a.pins("pen")).toEqual([...START_PINS.pen.slice(1), "#abcdef"])
    stop()
    const count = seen
    a.setPins("highlighter", ["#00ff00"])
    exchange(a.doc, b.doc)
    expect(seen).toBe(count)
    expect(b.pins("highlighter")).toEqual(["#00ff00"])
  })

  it("keeps the pen pins apart from the highlighter pins", () => {
    const library = new Library(new Y.Doc())
    library.setPins("highlighter", ["#00ff00"])
    expect(library.pins("pen")).toEqual([...START_PINS.pen])
    expect(library.pins("highlighter")).toEqual(["#00ff00"])
  })

  it("keeps one of two pins that two devices write at once, and loses no list", () => {
    const a = new Library(new Y.Doc())
    const b = new Library(new Y.Doc())
    exchange(a.doc, b.doc)
    a.setPins("pen", [...a.pins("pen"), "#aaaaaa"])
    b.setPins("pen", [...b.pins("pen"), "#bbbbbb"])
    exchange(a.doc, b.doc)
    expect(a.pins("pen")).toEqual(b.pins("pen"))
    expect(a.pins("pen").length).toBeGreaterThanOrEqual(7)
    expect(a.pins("pen").length).toBeLessThanOrEqual(MAX_PINS)
  })

  it("cleans a list that a broken device wrote", () => {
    const doc = new Y.Doc()
    doc.getMap("pins").set("pen", ["#AA0000", "bad", 3])
    expect(new Library(doc).pins("pen")).toEqual(["#aa0000"])
  })
})
