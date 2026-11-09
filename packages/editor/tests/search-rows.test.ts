import { expect, it } from "vitest"
import { matchContext, noteSearchRows, pdfSearchRows, rowWindow } from "../src/search/search-rows"

it("keeps original accents and limits the context", () => {
  expect(matchContext("Hello Café\nworld", 6, 10)).toEqual({ before: "Hello ", match: "Café", after: " world" })
  const context = matchContext("x".repeat(200), 90, 94)
  expect(context.before.length).toBe(33)
  expect(context.after.length).toBe(49)
})

it("lists PDF matches across items with page and match indexes", () => {
  const items = ["Hello ", "Café", " world"].map((str) => ({ str, hasEOL: false, transform: [], width: 1 }))
  expect(pdfSearchRows("p2", 2, items, [[{ item: 1, from: 0, to: 4 }, { item: 2, from: 0, to: 6 }]])).toEqual([
    { pageId: "p2", pageNumber: 2, index: 0, before: "Hello ", match: "Café world", after: "" },
  ])
})

it("lists text boxes and comments in engine order", () => {
  const rows = noteSearchRows("p3", 3, new Map([["text", "First café"], ["note", "Café again"]]), [
    { itemId: "text", kind: "text", from: 6, to: 10 }, { itemId: "note", kind: "note", from: 0, to: 4 },
  ])
  expect(rows.map((row) => [row.pageNumber, row.index, row.match])).toEqual([[3, 0, "café"], [3, 1, "Café"]])
})

it("keeps hundreds of rows outside the visible DOM window", () => {
  expect(rowWindow(1000, 7200, 288, 72)).toEqual({ start: 97, end: 107 })
  expect(rowWindow(0, 0, 288, 72)).toEqual({ start: 0, end: 0 })
  expect(rowWindow(2, 0, 288, 72)).toEqual({ start: 0, end: 2 })
})
