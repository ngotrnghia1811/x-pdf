import { describe, expect, it } from "vitest"
import { parseSearchMode } from "../src/app/prefs"
import { NOTE_UNITS, TEXT_BOX_WIDTH, type PageItem } from "../src/ink/page-items"
import { LINE_HEIGHT, textWidth, wrapText } from "../src/ink/text-layout"
import { textLines } from "../src/ink/item-geometry"
import type { PageEntry } from "../src/pages/page-model"
import { NoteEngine } from "../src/search/note-engine"
import { findNoteMatches, lineStarts, noteMatchRects, noteText, shownMarkRect } from "../src/search/note-search"
import { foldQuery } from "../src/search/page-text"

function text(id: string, str: string, size = 14, w = TEXT_BOX_WIDTH): PageItem {
  return { id, kind: "text", t: 0, x: 40, y: 100, w, size, color: "#000000", text: str, boxes: [] }
}

function note(id: string, str: string, x = 30, y = 50): PageItem {
  return { id, kind: "note", t: 0, x, y, w: 0, size: 0, color: "#000000", text: str, boxes: [] }
}

function highlight(id: string, str: string): PageItem {
  return { id, kind: "hl", t: 0, x: 0, y: 0, w: 0, size: 0, color: "#ffe500", text: str, boxes: [10, 10, 50, 12] }
}

function entry(id: string): PageEntry {
  return { id, inkKey: `page-${id}`, source: { kind: "own", n: 1 }, width: 600, height: 800, rotation: 0, orderKey: id, bookmarked: false }
}

const find = (items: PageItem[], query: string) => findNoteMatches(items, foldQuery(query))

describe("findNoteMatches", () => {
  it("finds a word in a text box and a comment, in item order", () => {
    const found = find([text("a", "Buy milk and eggs"), note("b", "Ask about the milk price")], "milk")
    expect(found.map((m) => [m.itemId, m.kind])).toEqual([
      ["a", "text"],
      ["b", "note"],
    ])
    expect(found[0]).toMatchObject({ from: 4, to: 8 })
  })

  it("ignores case and accents like the PDF search", () => {
    expect(find([text("a", "Un CAFÉ noir")], "cafe").length).toBe(1)
    expect(find([text("a", "Un cafe noir")], "CAFÉ").length).toBe(1)
    expect(find([text("a", "Phở bò")], "pho").length).toBe(1)
  })

  it("counts every match in one item and skips overlaps", () => {
    expect(find([text("a", "aaa aaa")], "aa").length).toBe(2)
    expect(find([text("a", "to do, to do, to do")], "to do").length).toBe(3)
  })

  it("treats a line break and a run of spaces as one space", () => {
    expect(find([text("a", "fix the\nbug   now")], "the bug now").length).toBe(1)
  })

  it("skips highlights and other kinds, and finds nothing for an empty query", () => {
    expect(find([highlight("h", "milk")], "milk")).toEqual([])
    expect(find([text("a", "milk")], "")).toEqual([])
    expect(find([text("a", "milk")], "   ")).toEqual([])
    expect(find([], "milk")).toEqual([])
    expect(find([text("a", "")], "milk")).toEqual([])
  })

  it("does not read the PDF text or the ink (no OCR)", () => {
    expect(find([text("a", "handwriting is not text")], "ink")).toEqual([])
  })
})

describe("noteMatchRects", () => {
  it("gives the box of the matched letters in a one-line text box", () => {
    const item = text("a", "Buy milk today")
    const [match] = find([item], "milk")
    const [rect, ...more] = noteMatchRects(item, match!)
    expect(more).toEqual([])
    expect(rect!.x).toBeCloseTo(40 + textWidth("Buy ", 14), 6)
    expect(rect!.width).toBeCloseTo(textWidth("milk", 14), 6)
    expect(rect!.y).toBe(100)
    expect(rect!.height).toBeCloseTo(LINE_HEIGHT * 14, 6)
  })

  it("gives one box per line for a match that wraps", () => {
    const item = text("a", "alpha beta gamma delta", 14, 80)
    expect(textLines(item).length).toBeGreaterThan(1)
    const [match] = find([item], "beta gamma")
    const rects = noteMatchRects(item, match!)
    expect(rects.length).toBe(2)
    expect(rects[1]!.y).toBeGreaterThan(rects[0]!.y)
    expect(rects[0]!.x).toBeGreaterThan(40)
    expect(rects[1]!.x).toBeCloseTo(40, 6)
  })

  it("finds a word on the second paragraph after an empty line", () => {
    const item = text("a", "first\n\nsecond line")
    const [match] = find([item], "second")
    const [rect] = noteMatchRects(item, match!)
    expect(rect!.y).toBeCloseTo(100 + 2 * LINE_HEIGHT * 14, 6)
    expect(rect!.x).toBeCloseTo(40, 6)
  })

  it("gives the icon box for a comment", () => {
    const item = note("b", "milk", 30, 50)
    const [match] = find([item], "milk")
    expect(noteMatchRects(item, match!)).toEqual([{ x: 30, y: 50, width: NOTE_UNITS, height: NOTE_UNITS }])
  })

  it("turns a box with the page", () => {
    const rect = { x: 100, y: 50, width: 40, height: 10 }
    expect(shownMarkRect(0, { width: 600, height: 800 }, rect)).toEqual(rect)
    // A quarter turn: x' = height - y, y' = x.
    expect(shownMarkRect(90, { width: 600, height: 800 }, rect)).toEqual({ x: 740, y: 100, width: 10, height: 40 })
    expect(shownMarkRect(180, { width: 600, height: 800 }, rect)).toEqual({ x: 460, y: 740, width: 40, height: 10 })
  })
})

describe("lineStarts", () => {
  it("finds each wrapped line in the text", () => {
    const source = noteText("alpha beta\ngamma delta epsilon")
    const lines = wrapText(source, 14, 60)
    const starts = lineStarts(source, lines)
    expect(starts.length).toBe(lines.length)
    lines.forEach((line, index) => expect(source.slice(starts[index], (starts[index] as number) + line.text.length)).toBe(line.text))
  })
})

describe("NoteEngine", () => {
  function setup(pages: Record<string, PageItem[]>) {
    const entries = Object.keys(pages).map(entry)
    let changes = 0
    const engine = new NoteEngine({ items: (e) => pages[e.id] ?? [] }, () => (changes += 1))
    engine.setPages(entries)
    return { engine, pages, entries, changes: () => changes }
  }

  it("counts the matches of all pages in page order", () => {
    const { engine } = setup({ p1: [text("a", "milk")], p2: [], p3: [note("b", "milk"), text("c", "more milk")] })
    engine.setQuery("milk")
    expect(engine.state()).toMatchObject({ query: "milk", total: 3, current: 1, reading: false, noText: false, waiting: false })
    expect(engine.current).toEqual({ pageId: "p1", index: 0 })
    expect(engine.matchesOf("p3").length).toBe(2)
  })

  it("selects a result row and keeps the current row in step with the arrows", () => {
    const { engine } = setup({ p1: [text("a", "milk")], p3: [note("b", "milk milk")] })
    engine.setQuery("milk")
    const version = engine.cursorVersion
    engine.select("p3", 1)
    expect(engine.current).toEqual({ pageId: "p3", index: 1 })
    expect(engine.state().current).toBe(3)
    expect(engine.cursorVersion).toBe(version + 1)
    engine.select("missing", 0)
    engine.select("p3", 99)
    expect(engine.state().current).toBe(3)
    engine.previous()
    expect(engine.state().current).toBe(2)
  })

  it("steps to the next and the previous match and wraps", () => {
    const { engine } = setup({ p1: [text("a", "milk")], p2: [note("b", "milk")] })
    engine.setQuery("milk")
    engine.next()
    expect(engine.current).toEqual({ pageId: "p2", index: 0 })
    expect(engine.state().current).toBe(2)
    engine.next()
    expect(engine.current).toEqual({ pageId: "p1", index: 0 })
    engine.previous()
    expect(engine.current).toEqual({ pageId: "p2", index: 0 })
  })

  it("gives no match and no cursor when there are no notes", () => {
    const { engine } = setup({ p1: [], p2: [] })
    engine.setQuery("milk")
    expect(engine.state()).toMatchObject({ total: 0, current: 0 })
    expect(engine.current).toBeNull()
    engine.next()
    expect(engine.current).toBeNull()
  })

  it("updates the count when a note changes, and the view does not jump", () => {
    const { engine, pages } = setup({ p1: [text("a", "milk")], p2: [note("b", "milk")] })
    engine.setQuery("milk")
    engine.next()
    const version = engine.cursorVersion
    pages["p2"] = [note("b", "milk"), text("c", "more milk")]
    engine.refreshPage("p2")
    expect(engine.state().total).toBe(3)
    // A remote edit that removes the current match moves the cursor, but silently.
    pages["p2"] = []
    engine.refreshPage("p2")
    expect(engine.state().total).toBe(1)
    expect(engine.current).toEqual({ pageId: "p1", index: 0 })
    expect(engine.cursorVersion).toBe(version)
  })

  it("jumps to the first match for a new query and for a restart", () => {
    const { engine } = setup({ p1: [text("a", "milk eggs")], p2: [note("b", "eggs")] })
    engine.setQuery("eggs")
    const first = engine.cursorVersion
    engine.next()
    expect(engine.cursorVersion).toBeGreaterThan(first)
    engine.setQuery("milk")
    expect(engine.current).toEqual({ pageId: "p1", index: 0 })
    engine.setQuery("")
    expect(engine.state()).toMatchObject({ total: 0, current: 0 })
    expect(engine.current).toBeNull()
  })

  it("follows the page list: a deleted page leaves the count", () => {
    const { engine, entries } = setup({ p1: [text("a", "milk")], p2: [note("b", "milk")] })
    engine.setQuery("milk")
    engine.setPages(entries.slice(0, 1))
    expect(engine.state().total).toBe(1)
  })
})

describe("the search switch", () => {
  it("reads the saved value and falls back to the PDF text", () => {
    expect(parseSearchMode("notes")).toBe("notes")
    expect(parseSearchMode("pdf")).toBe("pdf")
    expect(parseSearchMode(null)).toBe("pdf")
    expect(parseSearchMode("other")).toBe("pdf")
    expect(parseSearchMode(5)).toBe("pdf")
  })
})
