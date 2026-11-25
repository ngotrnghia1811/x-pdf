import { describe, expect, it } from "vitest"
import type { PageEntry } from "../src/pages/page-model"
import { matchRects } from "../src/search/mark-rects"
import { buildPageText, findMatches, foldQuery, foldWithMap, matchRanges, type TextItemLite } from "../src/search/page-text"
import { SearchEngine, textKey, type PageTextSource } from "../src/search/search-engine"

function item(str: string, hasEOL = false, x = 0): TextItemLite {
  return { str, hasEOL, transform: [10, 0, 0, 10, x, 700], width: str.length * 5 }
}

function entry(id: string, source: PageEntry["source"]): PageEntry {
  return { id, inkKey: `page-${id}`, source, width: 600, height: 800, rotation: 0, orderKey: id, bookmarked: false }
}

const own = (n: number): PageEntry => entry(`p${n}`, { kind: "own", n })

describe("search text", () => {
  it("ignores case and accents", () => {
    const text = buildPageText([item("Le Résumé de l'ÉTÉ")])
    expect(findMatches(text, foldQuery("resume")).length).toBe(1)
    expect(findMatches(text, foldQuery("RÉSUMÉ")).length).toBe(1)
    expect(findMatches(text, foldQuery("ete")).length).toBe(1)
    expect(findMatches(text, foldQuery("zzz")).length).toBe(0)
  })

  it("finds a match that crosses text items of one line", () => {
    const text = buildPageText([item("Hel"), item("lo Wor"), item("ld again")])
    const [match] = findMatches(text, foldQuery("hello world"))
    expect(match).toBeDefined()
    const ranges = matchRanges(text, match!)
    expect(ranges).toEqual([
      { item: 0, from: 0, to: 3 },
      { item: 1, from: 0, to: 6 },
      { item: 2, from: 0, to: 2 },
    ])
  })

  it("treats the end of a line as a space and a run of spaces as one space", () => {
    const text = buildPageText([item("one", true), item("two   three")])
    expect(findMatches(text, foldQuery("one two")).length).toBe(1)
    expect(findMatches(text, foldQuery("two three")).length).toBe(1)
  })

  it("maps a match back to the characters, also when folding changes the length", () => {
    // "ß" stays one character, and "İ" folds to two code units.
    const folded = foldWithMap("aİb")
    expect(folded.folded.length).toBe(folded.map.length)
    const text = buildPageText([item("aİb c")])
    const [match] = findMatches(text, foldQuery("c"))
    expect(matchRanges(text, match!)).toEqual([{ item: 0, from: 4, to: 5 }])
    const [b] = findMatches(text, foldQuery("b"))
    expect(matchRanges(text, b!)).toEqual([{ item: 0, from: 2, to: 3 }])
  })

  it("finds each match once and never overlaps", () => {
    const text = buildPageText([item("aaaa")])
    expect(findMatches(text, "aa").map((m) => [m.start, m.end])).toEqual([
      [0, 2],
      [2, 4],
    ])
    expect(findMatches(text, "")).toEqual([])
  })
})

describe("mark boxes", () => {
  it("boxes the part of an item that matches", () => {
    // The viewport of a page of 800 units at scale 1: y goes down.
    const view = [1, 0, 0, -1, 0, 800]
    const items = [item("abcdefghij", false, 100)]
    const [rect] = matchRects(items, [{ item: 0, from: 2, to: 4 }], view)
    // The item is 50 units wide, so two characters are 10 units wide.
    expect(rect!.x).toBeCloseTo(110)
    expect(rect!.width).toBeCloseTo(10)
    // The baseline is at y = 100 on the page as shown, the text is 10 high.
    expect(rect!.y).toBeCloseTo(90)
    expect(rect!.height).toBeCloseTo(12)
  })

  it("follows a rotated page", () => {
    // A page turned by 90 degrees: the text runs down the page.
    const view = [0, 1, 1, 0, 0, 0]
    const [rect] = matchRects([item("abcdefghij", false, 100)], [{ item: 0, from: 0, to: 10 }], view)
    expect(rect!.height).toBeCloseTo(50)
    expect(rect!.width).toBeCloseTo(12)
  })
})

describe("search engine", () => {
  function source(texts: Record<string, string[] | null>, reads: string[] = []): PageTextSource {
    return {
      async read(page) {
        const key = textKey(page) as string
        reads.push(key)
        const lines = texts[key]
        return lines === undefined || lines === null ? (lines === null ? null : []) : lines.map((line) => item(line, true))
      },
    }
  }

  async function settle(engine: SearchEngine): Promise<void> {
    for (let i = 0; i < 200; i++) {
      await new Promise((resolve) => setTimeout(resolve, 5))
      if (!engine.state().reading) return
    }
    throw new Error("the engine did not stop")
  }

  it("counts the matches over all pages, in view order, and walks through them", async () => {
    const engine = new SearchEngine(source({ "own:1": ["The cat sat"], "own:2": ["no match here"], "own:3": ["cat and CAT"] }), () => undefined)
    engine.setPages([own(1), own(2), own(3)])
    engine.setQuery("cat")
    await settle(engine)
    expect(engine.state()).toMatchObject({ total: 3, current: 1, noText: false })
    expect(engine.current).toEqual({ pageId: "p1", index: 0 })
    engine.next()
    expect(engine.current).toEqual({ pageId: "p3", index: 0 })
    engine.next()
    engine.next()
    expect(engine.current).toEqual({ pageId: "p1", index: 0 })
    engine.previous()
    expect(engine.current).toEqual({ pageId: "p3", index: 1 })
    expect(engine.state().current).toBe(3)
  })

  it("selects a result row and keeps the current row in step with the arrows", async () => {
    const engine = new SearchEngine(source({ "own:1": ["cat"], "own:3": ["cat cat"] }), () => undefined)
    engine.setPages([own(1), own(3)])
    engine.setQuery("cat")
    await settle(engine)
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
    engine.destroy()
  })

  it("reads a preferred page first (the file list opens a PDF at a match, unit 4.13)", async () => {
    const reads: string[] = []
    const texts: Record<string, string[]> = {}
    for (let n = 1; n <= 12; n++) texts[`own:${n}`] = [n === 9 ? "needle" : "hay"]
    const engine = new SearchEngine(source(texts, reads), () => undefined)
    engine.setPages(Array.from({ length: 12 }, (_, i) => own(i + 1)))
    engine.prefer("p9")
    engine.setQuery("needle")
    await settle(engine)
    expect(reads[0]).toBe("own:9")
    // The other pages follow in view order, and every page is read once.
    expect(reads.slice(1)).toEqual(["own:1", "own:2", "own:3", "own:4", "own:5", "own:6", "own:7", "own:8", "own:10", "own:11", "own:12"])
    expect(engine.matchesOf("p9").length).toBe(1)
  })

  it("reads in view order when no page is preferred", async () => {
    const reads: string[] = []
    const engine = new SearchEngine(source({ "own:1": ["a"], "own:2": ["a"], "own:3": ["a"] }, reads), () => undefined)
    engine.setPages([own(1), own(2), own(3)])
    engine.prefer("missing")
    engine.setQuery("a")
    await settle(engine)
    expect(reads).toEqual(["own:1", "own:2", "own:3"])
  })

  it("searches in the order of the page list, and skips template pages", async () => {
    const reads: string[] = []
    const engine = new SearchEngine(source({ "own:1": ["foo"], "own:2": ["foo"], [`${"c".repeat(64)}:1`]: ["foo"] }, reads), () => undefined)
    const joined = entry("jjjjjjjjjjjj", { kind: "joined", sha256: "c".repeat(64), n: 1 })
    const blank = entry("bbbbbbbbbbbb", { kind: "template", template: "blank" })
    engine.setPages([own(2), blank, joined, own(1)])
    engine.setQuery("foo")
    await settle(engine)
    expect(reads).toHaveLength(3)
    expect(reads).not.toContain(undefined)
    expect(engine.state().total).toBe(3)
    expect(engine.current?.pageId).toBe("p2")
    expect(engine.matchesOf("bbbbbbbbbbbb")).toEqual([])
    expect(engine.matchesOf("jjjjjjjjjjjj")).toHaveLength(1)
  })

  it("leaves a deleted page out when the page list changes", async () => {
    const engine = new SearchEngine(source({ "own:1": ["foo"], "own:2": ["foo"] }), () => undefined)
    engine.setPages([own(1), own(2)])
    engine.setQuery("foo")
    await settle(engine)
    expect(engine.state().total).toBe(2)
    engine.setPages([own(2)])
    expect(engine.state().total).toBe(1)
    expect(engine.current).toEqual({ pageId: "p2", index: 0 })
  })

  it("reports a PDF with no text", async () => {
    const engine = new SearchEngine(source({ "own:1": [], "own:2": [] }), () => undefined)
    engine.setPages([own(1), own(2)])
    engine.setQuery("anything")
    await settle(engine)
    expect(engine.state()).toMatchObject({ total: 0, current: 0, noText: true })
  })

  it("does not say no text while it reads, or when a PDF waits for its bytes", async () => {
    const engine = new SearchEngine(source({ "own:1": [], "own:2": null }), () => undefined)
    engine.setPages([own(1), own(2)])
    engine.setQuery("x")
    await settle(engine)
    expect(engine.state()).toMatchObject({ noText: false, waiting: true })
  })

  it("reads a few pages at a time and updates the count in between", async () => {
    const texts: Record<string, string[]> = {}
    for (let n = 1; n <= 40; n++) texts[`own:${n}`] = ["needle"]
    const counts: number[] = []
    const engine = new SearchEngine(source(texts), () => counts.push(engine.state().total))
    engine.setPages(Array.from({ length: 40 }, (_v, i) => own(i + 1)))
    engine.setQuery("needle")
    await settle(engine)
    expect(engine.state().total).toBe(40)
    // The count grew in steps of at most 3 pages.
    const steps = counts.slice(1).map((c, i) => c - (counts[i] as number)).filter((d) => d > 0)
    expect(Math.max(...steps)).toBeLessThanOrEqual(3)
    expect(steps.length).toBeGreaterThan(10)
  })

  it("an empty query clears the matches", async () => {
    const engine = new SearchEngine(source({ "own:1": ["foo"] }), () => undefined)
    engine.setPages([own(1)])
    engine.setQuery("foo")
    await settle(engine)
    engine.setQuery("  ")
    expect(engine.state()).toMatchObject({ total: 0, current: 0, noText: false })
    expect(engine.current).toBeNull()
  })
})
