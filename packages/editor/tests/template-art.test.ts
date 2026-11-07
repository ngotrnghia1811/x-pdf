import { describe, expect, it } from "vitest"
import { GRID_GAP, LINED_BOTTOM, LINED_GAP, LINED_TOP, templateLines } from "../src/viewer/template-art"

describe("template lines", () => {
  it("draws no line on a blank page", () => {
    expect(templateLines("blank", 595, 842)).toEqual([])
  })

  it("draws lined pages with a top margin and a bottom margin", () => {
    const lines = templateLines("lined", 595, 842)
    expect(lines.length).toBeGreaterThan(30)
    expect(lines[0]).toEqual({ x1: 0, y1: LINED_TOP, x2: 595, y2: LINED_TOP })
    const last = lines[lines.length - 1]!
    expect(last.y1).toBeLessThanOrEqual(842 - LINED_BOTTOM)
    expect(lines[1]!.y1 - lines[0]!.y1).toBeCloseTo(LINED_GAP)
    for (const line of lines) expect(line.y1).toBe(line.y2)
  })

  it("draws a grid with lines both ways at the same distance", () => {
    const lines = templateLines("grid", 595, 842)
    const horizontal = lines.filter((line) => line.y1 === line.y2)
    const vertical = lines.filter((line) => line.x1 === line.x2)
    expect(horizontal.length).toBe(Math.ceil(842 / GRID_GAP) - 1)
    expect(vertical.length).toBe(Math.ceil(595 / GRID_GAP) - 1)
    expect(horizontal[1]!.y1 - horizontal[0]!.y1).toBeCloseTo(GRID_GAP)
  })

  it("keeps the lines inside the page", () => {
    for (const kind of ["lined", "grid"] as const) {
      for (const line of templateLines(kind, 300, 400)) {
        expect(Math.min(line.x1, line.x2)).toBeGreaterThanOrEqual(0)
        expect(Math.max(line.x1, line.x2)).toBeLessThanOrEqual(300)
        expect(Math.min(line.y1, line.y2)).toBeGreaterThanOrEqual(0)
        expect(Math.max(line.y1, line.y2)).toBeLessThanOrEqual(400)
      }
    }
  })
})
