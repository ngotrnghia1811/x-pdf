import { describe, expect, it } from "vitest"
import { MAX_LINES, foldQuery, indexText, lineAround, rankHits, searchFile, type ContentHit } from "../src/content-search/hits"
import type { FilePlan } from "../src/content-search/page-plan"

function planOf(sha: string, count: number): FilePlan {
  return { fileId: "f", sha, pageCount: count, pages: Array.from({ length: count }, (_, i) => ({ view: i + 1, sha, page: i + 1 })) }
}

function find(pages: string[], query: string, plan = planOf("s", pages.length)): ContentHit | null {
  const text = indexText(pages)
  return searchFile(plan, (sha) => (sha === "s" ? text : undefined), foldQuery(query))
}

describe("content hits", () => {
  it("counts the matches of a file over all pages", () => {
    const hit = find(["one two one", "none", "one"], "one")
    // "none" holds "one" too: the search finds a word part, as the search inside a PDF does.
    expect(hit?.count).toBe(4)
  })

  it("gives null for no match and for an empty query", () => {
    expect(find(["alpha beta"], "gamma")).toBeNull()
    expect(find(["alpha beta"], "")).toBeNull()
    expect(find(["alpha beta"], "   ")).toBeNull()
  })

  it("ignores case, accents and runs of white space", () => {
    expect(find(["Le Résumé de l'ÉTÉ"], "resume")?.count).toBe(1)
    expect(find(["Le Résumé de l'ÉTÉ"], "RÉSUMÉ DE")?.count).toBe(1)
    expect(find(["alpha  beta"], "alpha beta")?.count).toBe(1)
    expect(find(["alpha beta"], "alpha   beta")?.count).toBe(1)
    expect(find(["ete"], "été")?.count).toBe(1)
  })

  it("cuts a line in three parts and keeps the letters of the PDF", () => {
    const hit = find(["The Résumé is ready"], "resume")
    expect(hit?.lines).toEqual([{ view: 1, before: "The ", match: "Résumé", after: " is ready" }])
  })

  it("keeps a combining accent in the matched word", () => {
    // "e" and U+0301 are two code units for one letter.
    const hit = find(["a re\u0301sume\u0301 b"], "resume")
    expect(hit?.lines[0]?.match).toBe("re\u0301sume\u0301")
    expect(hit?.lines[0]?.after).toBe(" b")
  })

  it("holds at most 3 lines and counts every match", () => {
    const pages = ["x one", "x one", "x one", "x one", "x one"]
    const hit = find(pages, "one")
    expect(hit?.count).toBe(5)
    expect(hit?.lines.length).toBe(MAX_LINES)
    expect(hit?.lines.map((line) => line.view)).toEqual([1, 2, 3])
  })

  it("gives one line for two matches that sit in one line of context", () => {
    const hit = find(["red green red blue"], "red")
    expect(hit?.count).toBe(2)
    expect(hit?.lines.length).toBe(1)
  })

  it("gives a line for each match that is far apart on one page", () => {
    const far = "red " + "lorem ipsum dolor sit amet ".repeat(8) + "red"
    const hit = find([far], "red")
    expect(hit?.count).toBe(2)
    expect(hit?.lines.length).toBe(2)
  })

  it("cuts a long line at a word and shows an ellipsis", () => {
    const text = "alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu NEEDLE nu xi omicron pi rho sigma tau upsilon phi chi psi omega"
    const line = find([text], "needle")?.lines[0]
    expect(line?.match).toBe("NEEDLE")
    expect(line?.before.startsWith("…")).toBe(true)
    expect(line?.after.endsWith("…")).toBe(true)
    expect(line?.before.length).toBeLessThanOrEqual(42)
    expect(line?.after.length).toBeLessThanOrEqual(42)
    // The cut leaves whole words.
    expect(line?.before).toBe("…zeta eta theta iota kappa lambda mu ")
  })

  it("does not cut a short text", () => {
    const line = find(["see NEEDLE here"], "needle")?.lines[0]
    expect(line).toEqual({ view: 1, before: "see ", match: "NEEDLE", after: " here" })
  })

  it("uses the view number of the plan and skips the pages that the plan skips", () => {
    // The plan reads PDF pages 1 and 3 as the pages 1 and 4 of the view (page 2 is blank).
    const plan: FilePlan = {
      fileId: "f",
      sha: "s",
      pageCount: 3,
      pages: [
        { view: 1, sha: "s", page: 1 },
        { view: 4, sha: "s", page: 3 },
      ],
    }
    const hit = find(["skip me", "needle on page two", "needle on page three"], "needle", plan)
    expect(hit?.count).toBe(1)
    expect(hit?.lines[0]?.view).toBe(4)
  })

  it("reads a joined page from another PDF", () => {
    const own = indexText(["nothing here"])
    const other = indexText(["first", "the needle"])
    const plan: FilePlan = {
      fileId: "f",
      sha: "s",
      pageCount: 1,
      pages: [
        { view: 1, sha: "s", page: 1 },
        { view: 2, sha: "o", page: 2 },
      ],
    }
    const hit = searchFile(plan, (sha) => (sha === "s" ? own : sha === "o" ? other : undefined), "needle")
    expect(hit?.lines[0]?.view).toBe(2)
  })

  it("skips a page whose text is not read yet", () => {
    const plan: FilePlan = { fileId: "f", sha: "s", pageCount: 2, pages: [{ view: 1, sha: "s", page: 1 }, { view: 2, sha: "missing", page: 1 }] }
    const text = indexText(["needle"])
    expect(searchFile(plan, (sha) => (sha === "s" ? text : undefined), "needle")?.count).toBe(1)
  })

  it("finds nothing in a scanned PDF with no text", () => {
    expect(find(["", "", ""], "needle")).toBeNull()
  })

  it("gives null when a map lookup falls outside the text", () => {
    const page = indexText(["abc"]).pages[0]!
    expect(lineAround(page, 10, 12)).toBeNull()
  })
})

describe("rank", () => {
  const hit = (fileId: string, count: number): ContentHit => ({ fileId, count, lines: [] })
  const names: Record<string, string> = { a: "Bravo", b: "Alpha", c: "Alpha", d: "File 10", e: "File 2" }
  const nameOf = (id: string) => names[id] ?? ""

  it("puts the most matches first", () => {
    expect(rankHits([hit("a", 1), hit("b", 5), hit("c", 3)], nameOf).map((h) => h.fileId)).toEqual(["b", "c", "a"])
  })

  it("orders a tie by name, with numbers as numbers, then by id", () => {
    expect(rankHits([hit("a", 2), hit("c", 2), hit("b", 2)], nameOf).map((h) => h.fileId)).toEqual(["b", "c", "a"])
    expect(rankHits([hit("d", 2), hit("e", 2)], nameOf).map((h) => h.fileId)).toEqual(["e", "d"])
  })

  it("does not change the list that it gets", () => {
    const hits = [hit("a", 1), hit("b", 5)]
    rankHits(hits, nameOf)
    expect(hits.map((h) => h.fileId)).toEqual(["a", "b"])
  })
})
