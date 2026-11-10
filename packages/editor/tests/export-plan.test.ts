import { describe, expect, it } from "vitest"
import * as Y from "yjs"
import { planExport, planSources, planTakes } from "../src/export/export-plan"
import { inkCopyFileName, inkCopyPath, isInkCopyFile } from "../src/export/ink-copy-name"
import { colorOperands, inkContent, inkMatrix, num, lineOperators, templateContent } from "../src/export/ink-content"
import { pageRotate, pageScale, visibleBox } from "../src/export/page-box"
import { InkDoc, pageKey } from "../src/ink/ink-doc"
import { makeStroke } from "../src/ink/stroke-model"
import { PageList } from "../src/pages/page-list"

const OWN = "a".repeat(64)
const OTHER = "b".repeat(64)
const SIZE = { width: 600, height: 800 }

function stroke(tool: "pen" | "highlighter", y: number) {
  return makeStroke({ tool, color: tool === "pen" ? "#000000" : "#ffe500", width: 4, points: [10, y, 100, y + 20, 200, y], device: "d", time: 1 })
}

function setup(pages: number) {
  const ink = new InkDoc(new Y.Doc(), pages)
  const list = new PageList(
    ink,
    Array.from({ length: pages }, () => SIZE),
    OWN,
  )
  return { ink, list }
}

describe("the export plan", () => {
  it("lists every page in order when nothing changed", () => {
    const { list } = setup(3)
    const plan = planExport(list.entries(), OWN, () => [])
    expect(plan.map((p) => p.source)).toEqual([
      { kind: "pdf", sha256: OWN, n: 1 },
      { kind: "pdf", sha256: OWN, n: 2 },
      { kind: "pdf", sha256: OWN, n: 3 },
    ])
    expect(plan.every((p) => p.rotation === 0 && p.strokes.length === 0 && p.width === 600 && p.height === 800)).toBe(true)
    expect(planSources(plan, OWN)).toEqual([OWN])
  })

  it("leaves out a deleted page, follows a move, a turn, a joined page and a template", () => {
    const { ink, list } = setup(4)
    list.remove("p2")
    list.move("p4", 0)
    list.rotate("p1", 1)
    const joined = list.addJoined("p3", OTHER, [{ n: 2, width: 300, height: 500 }])
    const template = list.addTemplate("p1", "lined")
    const plan = planExport(list.entries(), OWN, (key) => ink.strokes(key))
    expect(plan.map((p) => p.id)).toEqual(["p4", "p1", template, "p3", joined[0]])
    expect(plan.map((p) => p.source)).toEqual([
      { kind: "pdf", sha256: OWN, n: 4 },
      { kind: "pdf", sha256: OWN, n: 1 },
      { kind: "template", template: "lined" },
      { kind: "pdf", sha256: OWN, n: 3 },
      { kind: "pdf", sha256: OTHER, n: 2 },
    ])
    expect(plan.map((p) => p.rotation)).toEqual([0, 90, 0, 0, 0])
    expect(plan[4]).toMatchObject({ width: 300, height: 500 })
    // The own PDF is first in the list of sources.
    expect(planSources(plan, OWN)).toEqual([OWN, OTHER])
  })

  it("gives each page the strokes of its own array, also for an added page", () => {
    const { ink, list } = setup(2)
    const added = list.addTemplate("p2", "grid")
    ink.addStroke(pageKey(1), stroke("pen", 10))
    ink.addStroke(pageKey(1), stroke("highlighter", 50))
    ink.addStroke(`page-${added}`, stroke("pen", 90))
    const plan = planExport(list.entries(), OWN, (key) => ink.strokes(key))
    expect(plan.map((p) => p.strokes.length)).toEqual([2, 0, 1])
  })

  it("keeps the ink of a deleted page out of the export", () => {
    const { ink, list } = setup(2)
    ink.addStroke(pageKey(2), stroke("pen", 10))
    list.remove("p2")
    const plan = planExport(list.entries(), OWN, (key) => ink.strokes(key))
    expect(plan).toHaveLength(1)
    expect(plan[0]?.strokes).toHaveLength(0)
  })

  it("numbers the second use of one page as a second take", () => {
    const { list } = setup(2)
    list.addJoined("p2", OTHER, [{ n: 1, width: 1, height: 1 }, { n: 1, width: 1, height: 1 }, { n: 2, width: 1, height: 1 }])
    const plan = planExport(list.entries(), OWN, () => [])
    expect(planTakes(plan)).toEqual([0, 0, 0, 1, 0])
  })
})

describe("the ink copy name", () => {
  it("knows an ink copy by the end of the file name", () => {
    expect(isInkCopyFile("Notes (ink).pdf")).toBe(true)
    expect(isInkCopyFile("Notes (INK).PDF")).toBe(true)
    expect(isInkCopyFile("Notes (ink) (ink).pdf")).toBe(true)
    expect(isInkCopyFile(" (ink).pdf")).toBe(true)
    expect(isInkCopyFile("Notes.pdf")).toBe(false)
    expect(isInkCopyFile("Notes(ink).pdf")).toBe(false)
    expect(isInkCopyFile("Notes (ink) copy.pdf")).toBe(false)
    expect(isInkCopyFile("Notes (ink).pdf.txt")).toBe(false)
  })

  it("writes the copy next to the original", () => {
    expect(inkCopyPath("Notes.pdf")).toBe("Notes (ink).pdf")
    expect(inkCopyPath("Math/Year 2/Notes.PDF")).toBe("Math/Year 2/Notes (ink).pdf")
    expect(inkCopyFileName("Notes")).toBe("Notes (ink).pdf")
    expect(isInkCopyFile(inkCopyFileName("Notes"))).toBe(true)
  })

  it("makes no copy of a copy and no copy of a file that is not a PDF", () => {
    expect(inkCopyPath("Notes (ink).pdf")).toBeNull()
    expect(inkCopyPath("Notes.txt")).toBeNull()
  })
})

describe("the PDF content", () => {
  it("rounds numbers and never writes -0", () => {
    expect(num(1.23456)).toBe("1.23")
    expect(num(-0.001)).toBe("0")
    expect(num(300)).toBe("300")
    expect(num(0.005)).toBe("0.01")
  })

  it("turns a hex color into PDF color numbers", () => {
    expect(colorOperands("#000000")).toBe("0 0 0")
    expect(colorOperands("#ffffff")).toBe("1 1 1")
    expect(colorOperands("#c8d2e0")).toBe("0.784 0.824 0.878")
    expect(colorOperands("red")).toBe("0 0 0")
  })

  it("strokes a path and gives a single point round caps", () => {
    const ops = lineOperators([{ op: "M", x: 0, y: 0 }, { op: "L", x: 10, y: 0 }])
    expect(ops.startsWith("0 0 m\n")).toBe(true)
    expect(ops.endsWith("S")).toBe(true)
    expect(lineOperators([{ op: "M", x: 4, y: 5 }])).toBe("4 5 m\n4 5 l\nS")
    expect(lineOperators([])).toBe("")
  })

  it("turns the quadratic curve of the screen into a cubic curve of the same shape", () => {
    // The screen starts at (0, 0). Each curve has an outline point as control point
    // and ends in the middle between that point and the next one.
    const ops = lineOperators([{ op: "M", x: 0, y: 0 }, { op: "Q", cx: 30, cy: 0, x: 30, y: 30 }])
    const curves = ops.split("\n").filter((line) => line.endsWith(" c"))
    // Curve 1: control (0, 0), end (15, 0). C1 = p0 + 2/3 (q - p0) = (0, 0). C2 = end + 2/3 (q - end) = (5, 0).
    expect(curves[0]).toBe("20 0 30 10 30 30 c")
    // Curve 2: from (15, 0), control (30, 0), end (30, 15). C1 = (25, 0). C2 = (30, 5).
    expect(curves).toHaveLength(1)
  })

  it("draws the highlighter first with the state, then the pen without it", () => {
    const content = inkContent([stroke("pen", 10), stroke("highlighter", 50)], [1, 0, 0, -1, 0, 800], "/GInk-1")
    expect(content.startsWith("q 1 0 0 -1 0 800 cm\nq /GInk-1 gs\n")).toBe(true)
    expect(content.indexOf("1 0.898 0 RG")).toBeLessThan(content.indexOf("0 0 0 RG"))
    expect(content.indexOf("\nQ\n")).toBeLessThan(content.indexOf("0 0 0 RG"))
    expect(content.match(/1 J\n1 j/g)).toHaveLength(2)
    expect(content.endsWith("\nQ")).toBe(true)
  })

  it("writes nothing for a page with no stroke", () => {
    expect(inkContent([], [1, 0, 0, -1, 0, 800], "/G")).toBe("")
  })

  it("writes no state when the page has no highlighter", () => {
    expect(inkContent([stroke("pen", 10)], [1, 0, 0, -1, 0, 800], "")).not.toContain(" gs")
  })

  it("writes the lines of a template page from the bottom left corner", () => {
    expect(templateContent("blank", 595, 842)).toBe("")
    const lined = templateContent("lined", 595, 842)
    // The first line is 56.7 units from the top of the page.
    expect(lined).toContain("0 785.3 m 595 785.3 l")
    expect(lined).toContain("0.784 0.824 0.878 RG 0.6 w")
    expect(lined.endsWith("S\nQ")).toBe(true)
    const grid = templateContent("grid", 595, 842)
    expect(grid.split("\n").length).toBeGreaterThan(lined.split("\n").length)
  })
})

describe("the page box", () => {
  it("cuts the crop box by the media box", () => {
    expect(visibleBox({ x: 0, y: 0, width: 400, height: 600 }, { x: 20, y: 30, width: 500, height: 300 })).toEqual({ x0: 20, y0: 30, x1: 400, y1: 330 })
  })

  it("uses the media box when the crop box does not touch it", () => {
    expect(visibleBox({ x: 0, y: 0, width: 400, height: 600 }, { x: 900, y: 900, width: 10, height: 10 })).toEqual({ x0: 0, y0: 0, x1: 400, y1: 600 })
  })

  it("reads a rotation like pdf.js", () => {
    expect([pageRotate(0), pageRotate(90), pageRotate(-90), pageRotate(450), pageRotate(45)]).toEqual([0, 90, 270, 90, 0])
  })

  it("finds the scale of a user unit", () => {
    const box = { x0: 0, y0: 0, x1: 100, y1: 200 }
    expect(pageScale(box, 0, 200)).toBe(2)
    expect(pageScale(box, 90, 400)).toBe(2)
    expect(pageScale(box, 0, 0)).toBe(1)
  })

  it("maps the ink space for a page that is not turned", () => {
    expect(inkMatrix({ x0: 0, y0: 0, x1: 400, y1: 600 }, 0, 1)).toEqual([1, 0, 0, -1, 0, 600])
  })
})
