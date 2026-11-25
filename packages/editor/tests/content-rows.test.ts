import { describe, expect, it } from "vitest"
import { parseListSearchMode } from "../src/app/prefs"
import type { ContentState } from "../src/content-search/content-index"
import { contentStatus, matchesText } from "../src/list/content-rows"

function state(over: Partial<ContentState>): ContentState {
  return { reading: false, loaded: true, done: 0, total: 0, missing: 0, ...over }
}

describe("matchesText (unit 4.13)", () => {
  it("writes one match and many matches", () => {
    expect(matchesText(1)).toBe("1 match")
    expect(matchesText(2)).toBe("2 matches")
    expect(matchesText(41)).toBe("41 matches")
  })
})

describe("contentStatus (unit 4.13, Q-A 2:18.3 line 3)", () => {
  it("shows the reading line with the counts", () => {
    expect(contentStatus(state({ reading: true, done: 3, total: 12 }))).toBe("Reading the text of 3 of 12 PDFs")
  })

  it("uses the singular for one PDF", () => {
    expect(contentStatus(state({ reading: true, done: 0, total: 1 }))).toBe("Reading the text of 0 of 1 PDF")
  })

  it("shows a loading line before the stored text is loaded", () => {
    expect(contentStatus(state({ loaded: false }))).toBe("Loading the saved text of the PDFs.")
  })

  it("names the PDFs that wait for their file when the reader is idle", () => {
    expect(contentStatus(state({ missing: 2 }))).toBe("2 PDFs not on this device yet. x-pdf reads each one when it arrives.")
    expect(contentStatus(state({ missing: 1 }))).toBe("1 PDF not on this device yet. x-pdf reads each one when it arrives.")
  })

  it("shows no line when all text is read", () => {
    expect(contentStatus(state({ done: 5, total: 5 }))).toBe("")
  })

  it("prefers the reading line over the waiting line", () => {
    expect(contentStatus(state({ reading: true, done: 1, total: 4, missing: 2 }))).toBe("Reading the text of 1 of 4 PDFs")
  })
})

describe("parseListSearchMode (unit 4.13, Q-A 2:18.2 line 1)", () => {
  it("keeps content and falls back to names", () => {
    expect(parseListSearchMode("content")).toBe("content")
    expect(parseListSearchMode("names")).toBe("names")
    expect(parseListSearchMode(null)).toBe("names")
    expect(parseListSearchMode("other")).toBe("names")
    expect(parseListSearchMode(3)).toBe("names")
  })
})
