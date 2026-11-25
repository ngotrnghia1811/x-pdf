import { describe, expect, it } from "vitest"
import { boundaryY, dropSlots, findDrop, type DropHit, type DropRow } from "../src/list/drop-target"

// Rows of 40 px with a gap of 10 px, as the list shows them:
//   0 Alpha (open)  1 Sub (open)  2 X.pdf  3 A1.pdf  4 Bravo  5 Top.pdf
function sample(): DropRow[] {
  const spec: [string, "file" | "group", string | null, number][] = [
    ["Alpha", "group", null, 0],
    ["Sub", "group", "Alpha", 1],
    ["X", "file", "Sub", 2],
    ["A1", "file", "Alpha", 1],
    ["Bravo", "group", null, 0],
    ["Top", "file", null, 0],
  ]
  return spec.map(([id, kind, parentId, depth], index) => ({ id, kind, parentId, depth, top: index * 50, bottom: index * 50 + 40 }))
}

function ask(kind: "file" | "group", x: number, y: number, canPlace: (parentId: string | null, beforeId: string | null) => boolean = () => true, canMoveInto: (id: string) => boolean = () => true): DropHit | null {
  return findDrop({ rows: sample(), kind, x, y, contentLeft: 0, step: 44, canPlace, canMoveInto })
}

describe("drop slots", () => {
  it("lists a place before each group and one after the last group of a level", () => {
    const slots = dropSlots(sample(), "group")
    expect([...slots.keys()].sort()).toEqual([0, 1, 3, 4, 5])
    expect(slots.get(0)).toEqual([{ parentId: null, beforeId: "Alpha", depth: 0, boundary: 0 }])
    expect(slots.get(1)).toEqual([{ parentId: "Alpha", beforeId: "Sub", depth: 1, boundary: 1 }])
    // Sub is the last group of Alpha. Its place is after the rows inside Sub, before A1.pdf.
    expect(slots.get(3)).toEqual([{ parentId: "Alpha", beforeId: null, depth: 1, boundary: 3 }])
    expect(slots.get(4)).toEqual([{ parentId: null, beforeId: "Bravo", depth: 0, boundary: 4 }])
    expect(slots.get(5)).toEqual([{ parentId: null, beforeId: null, depth: 0, boundary: 5 }])
  })

  it("lists a place before each PDF and one after the last PDF of a level, and none between groups", () => {
    const slots = dropSlots(sample(), "file")
    expect([...slots.keys()].sort()).toEqual([2, 3, 4, 5, 6])
    expect(slots.get(3)?.map((slot) => slot.depth)).toEqual([2, 1])
    expect(slots.get(3)?.map((slot) => slot.beforeId)).toEqual([null, "A1"])
    expect(slots.get(4)).toEqual([{ parentId: "Alpha", beforeId: null, depth: 1, boundary: 4 }])
    expect(slots.get(0)).toBeUndefined()
    expect(slots.get(1)).toBeUndefined()
  })

  it("has no place for a level with no row of the kind", () => {
    expect(dropSlots([{ id: "G", kind: "group", parentId: null, depth: 0, top: 0, bottom: 40 }], "file").size).toBe(0)
    expect(dropSlots([], "group").size).toBe(0)
  })

  it("puts the line in the gap between two rows, and at the edges of the list", () => {
    const rows = sample()
    expect(boundaryY(rows, 0)).toBe(0)
    expect(boundaryY(rows, 4)).toBe(195)
    expect(boundaryY(rows, 6)).toBe(290)
  })
})

describe("find the drop", () => {
  it("drops into a group at the middle of its row", () => {
    expect(ask("group", 100, 4 * 50 + 20)).toEqual({ type: "into", groupId: "Bravo" })
    expect(ask("file", 100, 4 * 50 + 12)).toEqual({ type: "into", groupId: "Bravo" })
    expect(ask("file", 100, 4 * 50 + 28)).toEqual({ type: "into", groupId: "Bravo" })
  })

  it("makes a line at the top quarter, the bottom quarter and the gap above a group row", () => {
    expect(ask("group", 10, 4 * 50 + 5)).toMatchObject({ type: "line", parentId: null, beforeId: "Bravo", boundary: 4, y: 195 })
    expect(ask("group", 10, 4 * 50 - 5)).toMatchObject({ type: "line", parentId: null, beforeId: "Bravo", boundary: 4 })
    // The bottom quarter of Alpha is the line above the first row inside Alpha.
    expect(ask("group", 100, 36)).toMatchObject({ type: "line", parentId: "Alpha", beforeId: "Sub", boundary: 1 })
  })

  it("splits a PDF row in the top half and the bottom half", () => {
    // A1.pdf is row 3 (150 to 190). The top half is the line above it.
    expect(ask("file", 60, 160)).toMatchObject({ type: "line", parentId: "Alpha", beforeId: "A1", boundary: 3 })
    // The bottom half is the line below it. It is the end of the level Alpha.
    expect(ask("file", 60, 180)).toMatchObject({ type: "line", parentId: "Alpha", beforeId: null, boundary: 4 })
  })

  it("picks the level of a line from the place of the pointer", () => {
    // X.pdf is row 2 (100 to 140). Its bottom half is a line that ends two levels.
    expect(ask("file", 130, 130)).toMatchObject({ type: "line", parentId: "Sub", beforeId: null, depth: 2 })
    expect(ask("file", 55, 130)).toMatchObject({ type: "line", parentId: "Alpha", beforeId: "A1", depth: 1 })
    expect(ask("file", 0, 130)).toMatchObject({ depth: 1 })
  })

  it("leaves out a place that the library refuses", () => {
    // Without a valid place the middle of a group is still "into".
    expect(ask("file", 130, 130, (_parent, before) => before !== null)).toMatchObject({ type: "line", beforeId: "A1" })
    expect(ask("file", 130, 130, () => false)).toBeNull()
    expect(ask("group", 100, 4 * 50 + 5, () => false)).toEqual({ type: "into", groupId: "Bravo" })
    expect(ask("group", 100, 4 * 50 + 5, () => false, () => false)).toBeNull()
  })

  it("uses the line when the middle of a group is no place to drop into", () => {
    // WHY: a group that already holds the item gives a line, so the list can still change its order.
    expect(ask("file", 100, 4 * 50 + 20, () => true, () => false)).toMatchObject({ type: "line" })
  })

  it("finds nothing outside the rows", () => {
    expect(ask("group", 10, -5)).toBeNull()
    expect(ask("group", 10, 300)).toBeNull()
    expect(findDrop({ rows: [], kind: "group", x: 0, y: 0, contentLeft: 0, step: 44, canPlace: () => true, canMoveInto: () => true })).toBeNull()
  })

  it("drops a PDF into the group where the line is only a group edge", () => {
    // A PDF has no line between two groups, so the edge of the group drops into it.
    const rows: DropRow[] = [
      { id: "G1", kind: "group", parentId: null, depth: 0, top: 0, bottom: 40 },
      { id: "G2", kind: "group", parentId: null, depth: 0, top: 50, bottom: 90 },
    ]
    const hit = findDrop({ rows, kind: "file", x: 10, y: 55, contentLeft: 0, step: 44, canPlace: () => true, canMoveInto: () => true })
    expect(hit).toEqual({ type: "into", groupId: "G2" })
  })

  it("shows the end of the PDFs of the level above at the edge of the next group", () => {
    // Bravo has the line "after A1.pdf" at its top edge, because A1.pdf is the last PDF of Alpha.
    expect(ask("file", 10, 4 * 50 + 5)).toMatchObject({ type: "line", parentId: "Alpha", beforeId: null, boundary: 4 })
  })
})
