import { createHash } from "node:crypto"
import { describe, expect, it } from "vitest"
import * as Y from "yjs"
import { makeTestPdf } from "../make-test-pdf.mjs"
import { buildExportPdf } from "../src/export/build-pdf"
import { planExport, planSources } from "../src/export/export-plan"
import { InkDoc } from "../src/ink/ink-doc"
import { makeStroke } from "../src/ink/stroke-model"
import { inkKey, isPageId } from "../src/pages/page-id"
import { PageList } from "../src/pages/page-list"
import { PageSelection } from "../src/pages/page-selection"
import { readPdf } from "./pdf-read"

// Unit 1.6: copy pages with their ink, delete many pages, and the marks of the
// select mode.

const PDF = new Uint8Array(
  makeTestPdf({
    pages: [
      { lines: ["Alpha page"], width: 400, height: 600 },
      { lines: ["Beta page"], width: 400, height: 600 },
      { lines: ["Gamma page"], width: 400, height: 600 },
      { lines: ["Delta page"], width: 400, height: 600 },
    ],
  }),
)
const SHA = createHash("sha256").update(PDF).digest("hex")
const OTHER = "b".repeat(64)
const SIZE = { width: 400, height: 600 }

function stroke(device: string, y: number) {
  return makeStroke({ tool: "pen", color: "#1f4fbf", width: 3, points: [20, y, 120, y + 30, 220, y], device, time: 1 })
}

function device(pages = 4, doc = new Y.Doc()) {
  const ink = new InkDoc(doc, pages)
  const list = new PageList(
    ink,
    Array.from({ length: pages }, () => SIZE),
    SHA,
  )
  return { doc, ink, list }
}

const ids = (d: { list: PageList }): string[] => d.list.entries().map((entry) => entry.id)

function exchange(a: Y.Doc, b: Y.Doc): void {
  Y.applyUpdate(a, Y.encodeStateAsUpdate(b), "remote")
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a), "remote")
}

describe("copy pages", () => {
  it("makes new pages with new ids right after the last marked page, in order", () => {
    const d = device()
    const copies = d.list.copyPages(["p3", "p1"], "p3")
    expect(copies).toHaveLength(2)
    expect(copies.every(isPageId)).toBe(true)
    expect(new Set([...copies, "p1", "p2", "p3", "p4"]).size).toBe(6)
    // The sources keep their view order: p1 first, then p3.
    expect(ids(d)).toEqual(["p1", "p2", "p3", copies[0], copies[1], "p4"])
  })

  it("puts the copies before a page when asked", () => {
    const d = device()
    const [copy] = d.list.copyPages(["p2"], "p2", "before")
    expect(ids(d)).toEqual(["p1", copy, "p2", "p3", "p4"])
    const [last] = d.list.copyPages(["p4"], "p1", "before")
    expect(ids(d)[0]).toBe(last)
  })

  it("copies the ink with new stroke ids and keeps the source ink", () => {
    const d = device()
    d.ink.addStroke("page-1", stroke("a", 50))
    d.ink.addStroke("page-1", stroke("a", 150))
    const [copy] = d.list.copyPages(["p1"], "p1")
    const source = d.ink.strokes("page-1")
    const copied = d.ink.strokes(inkKey(copy as string))
    expect(source).toHaveLength(2)
    expect(copied).toHaveLength(2)
    expect(copied.map((s) => s.pts)).toEqual(source.map((s) => s.pts))
    expect(copied.map((s) => s.color)).toEqual(source.map((s) => s.color))
    const sourceIds = new Set(source.map((s) => s.id))
    expect(copied.every((s) => !sourceIds.has(s.id))).toBe(true)
    expect(new Set(copied.map((s) => s.id)).size).toBe(2)
  })

  it("keeps the source, the size and the rotation, and does not copy the bookmark", () => {
    const d = device()
    d.list.rotate("p2", 1)
    d.list.toggleBookmark("p2")
    const lined = d.list.addTemplate("p3", "lined")
    const joined = d.list.addJoined("p4", OTHER, [{ n: 2, width: 300, height: 500 }])[0] as string
    const copies = d.list.copyPages(["p2", lined, joined], joined)
    const entries = new Map(d.list.entries().map((entry) => [entry.id, entry]))
    expect(entries.get(copies[0] as string)).toMatchObject({ source: { kind: "joined", sha256: SHA, n: 2 }, rotation: 90, width: 400, height: 600, bookmarked: false })
    expect(entries.get(copies[1] as string)).toMatchObject({ source: { kind: "template", template: "lined" }, rotation: 0, width: 400, height: 600 })
    expect(entries.get(copies[2] as string)).toMatchObject({ source: { kind: "joined", sha256: OTHER, n: 2 }, width: 300, height: 500 })
    expect(entries.get("p2")?.bookmarked).toBe(true)
    // The bytes of the open PDF are not a joined source.
    expect(d.list.sources()).toEqual([OTHER])
  })

  it("does nothing for an unknown page or an empty list", () => {
    const d = device()
    expect(d.list.copyPages([], "p1")).toEqual([])
    expect(d.list.copyPages(["nothing"], "p1")).toEqual([])
    expect(d.list.copyPages(["p1"], "nothing")).toEqual([])
    expect(ids(d)).toEqual(["p1", "p2", "p3", "p4"])
  })

  it("undoes the whole copy in one step and redoes it", () => {
    const d = device()
    d.ink.addStroke("page-1", stroke("a", 50))
    d.ink.addStroke("page-2", stroke("a", 80))
    d.ink.endStep()
    const copies = d.list.copyPages(["p1", "p2"], "p2")
    expect(ids(d)).toHaveLength(6)
    d.ink.undoManager.undo()
    expect(ids(d)).toEqual(["p1", "p2", "p3", "p4"])
    for (const id of copies) expect(d.ink.strokes(inkKey(id))).toHaveLength(0)
    // The sources keep their ink.
    expect(d.ink.strokes("page-1")).toHaveLength(1)
    expect(d.ink.strokes("page-2")).toHaveLength(1)
    d.ink.undoManager.redo()
    expect(ids(d)).toEqual(["p1", "p2", copies[0], copies[1], "p3", "p4"])
    expect(d.ink.strokes(inkKey(copies[0] as string))).toHaveLength(1)
    expect(d.ink.strokes(inkKey(copies[1] as string))).toHaveLength(1)
  })

  it("shows the copy and its ink on the other device at once", () => {
    const a = device()
    const b = device(4, new Y.Doc())
    exchange(a.doc, b.doc)
    a.ink.addStroke("page-1", stroke("a", 50))
    const [copy] = a.list.copyPages(["p1"], "p1")
    exchange(a.doc, b.doc)
    expect(ids(b)).toEqual(["p1", copy, "p2", "p3", "p4"])
    expect(b.ink.strokes(inkKey(copy as string))).toHaveLength(1)
  })

  it("loses no stroke when another device draws on the source during the copy", () => {
    const a = device()
    const b = device(4, new Y.Doc())
    exchange(a.doc, b.doc)
    a.ink.addStroke("page-1", stroke("a", 50))
    exchange(a.doc, b.doc)
    // A copies the page. B draws on the source before it sees the copy.
    const [copy] = a.list.copyPages(["p1"], "p1")
    b.ink.addStroke("page-1", stroke("b", 300))
    exchange(a.doc, b.doc)
    expect(a.ink.strokes("page-1")).toHaveLength(2)
    expect(b.ink.strokes("page-1")).toHaveLength(2)
    expect(a.ink.strokes(inkKey(copy as string))).toHaveLength(1)
    // A undoes the copy. The stroke of B stays.
    a.ink.undoManager.undo()
    exchange(a.doc, b.doc)
    expect(ids(a)).toEqual(["p1", "p2", "p3", "p4"])
    expect(ids(b)).toEqual(["p1", "p2", "p3", "p4"])
    expect(b.ink.strokes("page-1")).toHaveLength(2)
  })

  it("keeps a stroke that another device draws on the copy before it undoes", () => {
    const a = device()
    const b = device(4, new Y.Doc())
    exchange(a.doc, b.doc)
    const [copy] = a.list.copyPages(["p1"], "p1")
    exchange(a.doc, b.doc)
    b.ink.addStroke(inkKey(copy as string), stroke("b", 100))
    exchange(a.doc, b.doc)
    a.ink.undoManager.undo()
    exchange(a.doc, b.doc)
    // The page leaves the view. The stroke of B stays in the ink document.
    expect(ids(a)).toEqual(["p1", "p2", "p3", "p4"])
    expect(b.ink.strokes(inkKey(copy as string))).toHaveLength(1)
  })
})

describe("delete many pages", () => {
  it("deletes the marked pages in one undo step and brings them back", () => {
    const d = device()
    d.ink.addStroke("page-2", stroke("a", 50))
    d.ink.endStep()
    expect(d.list.removeMany(["p2", "p4"])).toBe(true)
    expect(ids(d)).toEqual(["p1", "p3"])
    d.ink.undoManager.undo()
    expect(ids(d)).toEqual(["p1", "p2", "p3", "p4"])
    expect(d.ink.strokes("page-2")).toHaveLength(1)
  })

  it("never deletes all pages", () => {
    const d = device(3)
    expect(d.list.removeMany(["p1", "p2", "p3"])).toBe(false)
    expect(ids(d)).toEqual(["p1", "p2", "p3"])
    expect(d.list.removeMany(["p1", "p2"])).toBe(true)
    expect(d.list.removeMany(["p3"])).toBe(false)
    expect(d.list.remove("p3")).toBe(false)
    expect(ids(d)).toEqual(["p3"])
  })

  it("counts a copy and the pages together for the rule", () => {
    const d = device(1)
    const [copy] = d.list.copyPages(["p1"], "p1")
    expect(d.list.removeMany(["p1", copy as string])).toBe(false)
    expect(d.list.removeMany(["p1"])).toBe(true)
    expect(ids(d)).toEqual([copy])
  })

  it("ignores unknown ids and an empty list", () => {
    const d = device()
    expect(d.list.removeMany([])).toBe(false)
    expect(d.list.removeMany(["nothing"])).toBe(false)
    expect(ids(d)).toHaveLength(4)
  })

  it("keeps the ink that another device draws on a deleted page", () => {
    const a = device()
    const b = device(4, new Y.Doc())
    exchange(a.doc, b.doc)
    a.list.removeMany(["p2"])
    b.ink.addStroke("page-2", stroke("b", 70))
    exchange(a.doc, b.doc)
    expect(ids(a)).toEqual(["p1", "p3", "p4"])
    a.ink.undoManager.undo()
    expect(ids(a)).toEqual(["p1", "p2", "p3", "p4"])
    expect(a.ink.strokes("page-2")).toHaveLength(1)
  })
})

describe("marks of the select mode", () => {
  it("marks, unmarks and lists in view order", () => {
    const marks = new PageSelection()
    const entries = [{ id: "p1" }, { id: "p2" }, { id: "p3" }]
    expect(marks.toggle("p3")).toBe(true)
    expect(marks.toggle("p1")).toBe(true)
    expect(marks.size).toBe(2)
    expect(marks.inOrder(entries)).toEqual(["p1", "p3"])
    expect(marks.toggle("p3")).toBe(false)
    expect(marks.has("p3")).toBe(false)
    marks.clear()
    expect(marks.size).toBe(0)
  })

  it("drops the mark of a page that is gone", () => {
    const marks = new PageSelection()
    marks.toggle("p1")
    marks.toggle("p2")
    marks.prune([{ id: "p2" }, { id: "p3" }])
    expect(marks.has("p1")).toBe(false)
    expect(marks.has("p2")).toBe(true)
  })
})

describe("export of a copied page", () => {
  const files = new Map([[SHA, PDF]])

  async function exportOf(d: ReturnType<typeof device>): Promise<Awaited<ReturnType<typeof readPdf>>> {
    const plan = planExport(d.list.entries(), SHA, (key) => d.ink.strokes(key))
    expect(planSources(plan, SHA)).toEqual([SHA])
    const bytes = await buildExportPdf(plan, SHA, { loadBytes: async (hash) => files.get(hash) ?? null, yieldNow: async () => {} })
    return readPdf(bytes)
  }

  it("writes the copy as its own page with the copied ink", async () => {
    const d = device()
    d.ink.addStroke("page-1", stroke("a", 50))
    d.ink.addStroke("page-1", stroke("a", 150))
    d.list.copyPages(["p1", "p2"], "p2")
    const facts = await exportOf(d)
    expect(facts.pages.map((p) => p.text.trim())).toEqual(["Alpha page", "Beta page", "Alpha page", "Beta page", "Gamma page", "Delta page"])
    const [first, second, copyOfFirst, copyOfSecond] = facts.pages
    expect(first?.pathLength).toBeGreaterThan(0)
    expect(second?.pathLength).toBe(0)
    expect(copyOfFirst?.pathLength).toBe(first?.pathLength)
    expect(copyOfSecond?.pathLength).toBe(0)
  })

  it("writes the rotation and a template copy", async () => {
    const d = device()
    d.list.rotate("p1", 1)
    const lined = d.list.addTemplate("p1", "lined")
    d.ink.addStroke(inkKey(lined), stroke("a", 100))
    d.list.copyPages(["p1", lined], lined)
    const facts = await exportOf(d)
    expect(facts.pages.map((p) => p.rotate)).toEqual([90, 0, 90, 0, 0, 0, 0])
    expect(facts.pages[1]?.pathLength).toBe(facts.pages[3]?.pathLength)
    expect(facts.pages[1]?.pathLength).toBeGreaterThan(0)
  })
})
