import { describe, expect, it } from "vitest"
import { buildPageText, findMatches, foldQuery, type TextItemLite } from "../src/search/page-text"
import { CONTENT_VERSION, MAX_PAGE_CHARS, makeRecord, pageString, readRecord, recordChars, recordIsEmpty } from "../src/content-search/text-record"

function item(str: string, hasEOL = false): TextItemLite {
  return { str, hasEOL, transform: [10, 0, 0, 10, 0, 700], width: str.length * 5 }
}

describe("page string", () => {
  it("joins the items as the search inside a PDF does", () => {
    expect(pageString([item("Hel"), item("lo", true), item("world")])).toBe("Hello world")
  })

  it("cuts a run of white space to one space and trims the ends", () => {
    expect(pageString([item("  one \n\t two   "), item("three  ")])).toBe("one two three")
  })

  it("keeps the letters and the accents as the PDF prints them", () => {
    expect(pageString([item("Le Résumé")])).toBe("Le Résumé")
  })

  it("gives an empty string for a page with no text", () => {
    expect(pageString([])).toBe("")
    expect(pageString([item("   ")])).toBe("")
  })

  it("cuts a page at the limit", () => {
    expect(pageString([item("a".repeat(MAX_PAGE_CHARS + 50))]).length).toBe(MAX_PAGE_CHARS)
  })

  it("finds the same matches as the text that the search inside a PDF reads", () => {
    const items = [item("Le  Résu"), item("mé de l'été", true), item("fin")]
    const query = foldQuery("resume de")
    const inPdf = findMatches(buildPageText(items), query).length
    const stored = findMatches({ folded: buildPageText([item(pageString(items))]).folded }, query).length
    expect(stored).toBe(inPdf)
    expect(stored).toBe(1)
  })
})

describe("text record", () => {
  it("keeps the version and the pages", () => {
    const record = makeRecord("abc", ["one", "", "three"])
    expect(record).toEqual({ sha: "abc", version: CONTENT_VERSION, pages: ["one", "", "three"] })
  })

  it("does not share the page list of the caller", () => {
    const pages = ["a"]
    const record = makeRecord("abc", pages)
    pages.push("b")
    expect(record.pages).toEqual(["a"])
  })

  it("reads a record that was stored", () => {
    const record = makeRecord("abc", ["one", "two"])
    expect(readRecord(JSON.parse(JSON.stringify(record)))).toEqual(record)
  })

  it("refuses a value that is not a record of this version", () => {
    expect(readRecord(null)).toBeNull()
    expect(readRecord("text")).toBeNull()
    expect(readRecord({ sha: "a", version: CONTENT_VERSION + 1, pages: [] })).toBeNull()
    expect(readRecord({ sha: "a", version: CONTENT_VERSION, pages: "x" })).toBeNull()
    expect(readRecord({ sha: "a", version: CONTENT_VERSION, pages: ["x", 3] })).toBeNull()
    expect(readRecord({ sha: 3, version: CONTENT_VERSION, pages: [] })).toBeNull()
  })

  it("counts the characters and finds a record with no text", () => {
    expect(recordChars(makeRecord("a", ["one", "", "four"]))).toBe(7)
    expect(recordIsEmpty(makeRecord("a", ["", ""]))).toBe(true)
    expect(recordIsEmpty(makeRecord("a", ["", "x"]))).toBe(false)
    expect(recordIsEmpty(makeRecord("a", []))).toBe(true)
  })
})
