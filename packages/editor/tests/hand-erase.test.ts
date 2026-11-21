import { describe, expect, it } from "vitest"
import { deletedCopy, partCut, scribbledLines, sweepOf, wholeHits } from "../src/diagrams/hand-erase"
import { itemPoints } from "../src/diagrams/hand-line"
import { arrow, box, flatHand, stamp } from "./hand-items"

// Unit 4.9: the eraser and the scribble only touch hand lines (Q-A 2:3.3
// line 4). A box, an arrow or a text must never go by a slip.

// A thin line, so the sweep radius decides what is hit.
const THIN = 0.1

function scene() {
  return [
    flatHand("long", 0, 200, 100, THIN),
    flatHand("far", 0, 200, 400, THIN),
    box("box", 50, 80, 100, 40),
    arrow("arrow", 0, 100, 200, 0),
    { ...box("text", 80, 90, 60, 20, "text"), points: undefined },
  ]
}

describe("sweep of the eraser", () => {
  it("turns a radius in screen pixels into scene units", () => {
    expect(sweepOf(1, 2, 3, 4, 10, 2)).toEqual({ ax: 1, ay: 2, bx: 3, by: 4, radius: 5 })
    expect(sweepOf(1, 2, 3, 4, 10, 0.5).radius).toBe(20)
  })
})

describe("eraser, mode Whole", () => {
  it("hits a hand line under the sweep and no other element", () => {
    const hits = wholeHits(scene(), sweepOf(100, 100, 100, 100, 8, 1))
    expect(hits).toEqual(["long"])
  })

  it("never hits a box, an arrow or a text, even when they lie under the sweep", () => {
    const items = scene().filter((item) => item.type !== "freedraw")
    expect(wholeHits(items, sweepOf(100, 100, 100, 100, 50, 1))).toEqual([])
  })

  it("hits nothing when the sweep is far away", () => {
    expect(wholeHits(scene(), sweepOf(100, 250, 100, 250, 8, 1))).toEqual([])
  })

  it("skips a deleted hand line and a locked hand line", () => {
    const [long] = scene()
    const deleted = { ...long!, isDeleted: true }
    const locked = { ...long!, id: "locked", locked: true }
    expect(wholeHits([deleted, locked], sweepOf(100, 100, 100, 100, 8, 1))).toEqual([])
  })

  it("reaches farther in the scene when the zoom is small", () => {
    const sweep = sweepOf(100, 115, 100, 115, 10, 0.5)
    expect(wholeHits(scene(), sweep)).toEqual(["long"])
    expect(wholeHits(scene(), sweepOf(100, 115, 100, 115, 10, 2))).toEqual([])
  })
})

describe("eraser, mode Part", () => {
  it("cuts a hand line into two lines that keep the style", () => {
    const items = scene()
    const cut = partCut(items, sweepOf(100, 100, 100, 100, 8, 1), () => stamp())
    expect(cut.remove).toEqual(["long"])
    expect(cut.add).toHaveLength(2)
    const original = items[0]!
    for (const piece of cut.add) {
      expect(piece).toMatchObject({ type: "freedraw", strokeColor: original.strokeColor, strokeWidth: original.strokeWidth, opacity: original.opacity })
    }
    const [left, right] = cut.add.map((piece) => itemPoints(piece))
    expect(Math.max(...(left as number[]).filter((_, i) => i % 2 === 0))).toBeLessThan(100)
    expect(Math.min(...(right as number[]).filter((_, i) => i % 2 === 0))).toBeGreaterThan(100)
  })

  it("leaves the whole line when the sweep misses it", () => {
    const cut = partCut(scene(), sweepOf(100, 250, 100, 250, 8, 1), () => stamp())
    expect(cut).toEqual({ remove: [], add: [] })
  })

  it("never cuts a box, an arrow or a text", () => {
    const items = scene().filter((item) => item.type !== "freedraw")
    expect(partCut(items, sweepOf(100, 100, 100, 100, 50, 1), () => stamp())).toEqual({ remove: [], add: [] })
  })

  it("gives each piece its own id", () => {
    const cut = partCut(scene(), sweepOf(100, 100, 100, 100, 8, 1), () => stamp())
    expect(new Set(cut.add.map((piece) => piece.id)).size).toBe(cut.add.length)
  })
})

describe("scribble to erase", () => {
  // A band that covers x 90 to 210 and y 90 to 110.
  const area = [90, 90, 210, 90, 210, 110, 90, 110]

  it("picks a hand line under the scribble", () => {
    expect(scribbledLines(area, [flatHand("under", 100, 200, 100)])).toEqual(["under"])
  })

  it("does not pick a hand line that lies far away", () => {
    expect(scribbledLines(area, [flatHand("away", 100, 200, 300)])).toEqual([])
  })

  it("never picks a box, an arrow or a text under the scribble", () => {
    const items = [box("box", 100, 90, 100, 20), arrow("arrow", 100, 100, 100, 0), { ...box("text", 100, 90, 60, 20, "text") }]
    expect(scribbledLines(area, items)).toEqual([])
  })

  it("never picks a locked hand line", () => {
    expect(scribbledLines(area, [{ ...flatHand("locked", 100, 200, 100), locked: true }])).toEqual([])
  })
})

describe("deleted copy", () => {
  it("marks the element as deleted and grows its version", () => {
    const line = flatHand("a", 0, 50, 0)
    const copy = deletedCopy(line, { nonce: 7, now: 9 })
    expect(copy).toMatchObject({ id: "a", isDeleted: true, version: line.version + 1, versionNonce: 7, updated: 9 })
    expect(line.isDeleted).toBe(false)
  })
})
