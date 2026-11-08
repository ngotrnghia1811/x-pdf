import { describe, expect, it } from "vitest"
import * as Y from "yjs"
import { InkDoc, pageKey } from "../src/ink/ink-doc"
import { moveTransform, resizeTransform, strokeBounds, transformStroke } from "../src/ink/lasso-transform"
import { makeStroke, strokeCopy, strokePoints, type StrokeItem } from "../src/ink/stroke-model"

// Unit 2.2: each lasso action is one undo step of this device, and no stroke
// is lost when another device changes the page at the same time.

const PAGE = { width: 600, height: 800 }
const key = pageKey(1)

function line(y: number, color = "#000000"): StrokeItem {
  return makeStroke({ tool: "pen", color, width: 2, points: [10, y, 100, y], device: "A", time: 1 })
}

// Two devices that connect and disconnect, like the hub of unit 1.2.
function pair() {
  const docA = new Y.Doc()
  const docB = new Y.Doc()
  let online = true
  docA.on("update", (update: Uint8Array, origin: unknown) => {
    if (online && origin !== "remote") Y.applyUpdate(docB, update, "remote")
  })
  docB.on("update", (update: Uint8Array, origin: unknown) => {
    if (online && origin !== "remote") Y.applyUpdate(docA, update, "remote")
  })
  const sync = (): void => {
    Y.applyUpdate(docB, Y.encodeStateAsUpdate(docA), "remote")
    Y.applyUpdate(docA, Y.encodeStateAsUpdate(docB), "remote")
  }
  return {
    a: new InkDoc(docA, 2),
    b: new InkDoc(docB, 2),
    offline: () => {
      online = false
    },
    online: () => {
      online = true
      sync()
    },
  }
}

function seed(ink: InkDoc, ys: number[]): StrokeItem[] {
  const strokes = ys.map((y) => line(y))
  for (const stroke of strokes) {
    ink.endStep()
    ink.addStroke(key, stroke)
    ink.endStep()
  }
  return strokes
}

const ys = (ink: InkDoc): number[] => ink.strokes(key).map((s) => Math.round(strokePoints(s)[1] as number))

describe("lasso actions in the ink document", () => {
  it("moves strokes in place of the old ones, in the same order, as one undo step", () => {
    const { a } = pair()
    const [first, second, third] = seed(a, [10, 20, 30]) as [StrokeItem, StrokeItem, StrokeItem]
    const moves = new Map([
      [first.id, transformStroke(first, moveTransform(strokeBounds(first), 0, 100, PAGE))],
      [third.id, transformStroke(third, moveTransform(strokeBounds(third), 0, 100, PAGE))],
    ])
    a.endStep()
    const next = a.replaceStrokes(key, moves)
    a.endStep()
    expect(next).toHaveLength(2)
    expect(ys(a)).toEqual([110, 20, 130])
    expect(a.strokes(key).map((s) => s.id)).not.toContain(first.id)
    expect(a.strokes(key)[1]?.id).toBe(second.id)
    a.undoManager.undo()
    expect(ys(a)).toEqual([10, 20, 30])
    expect(a.strokes(key).map((s) => s.id)).toEqual([first.id, second.id, third.id])
    a.undoManager.redo()
    expect(ys(a)).toEqual([110, 20, 130])
  })

  it("resizes strokes as one undo step and scales the width", () => {
    const { a } = pair()
    const [only] = seed(a, [100]) as [StrokeItem]
    const bounds = strokeBounds(only)
    const t = resizeTransform(bounds, "se", { x: bounds.minX + (bounds.maxX - bounds.minX) * 2, y: bounds.minY + (bounds.maxY - bounds.minY) * 2 }, PAGE)
    a.endStep()
    a.replaceStrokes(key, new Map([[only.id, transformStroke(only, t)]]))
    a.endStep()
    expect(a.strokes(key)[0]?.width).toBeCloseTo(4, 5)
    a.undoManager.undo()
    expect(a.strokes(key)[0]?.width).toBe(2)
    expect(a.strokes(key)).toHaveLength(1)
  })

  it("recolors as one undo step and keeps the tool", () => {
    const { a } = pair()
    const highlighter = makeStroke({ tool: "highlighter", color: "#ffd400", width: 12, points: [10, 10, 100, 10], device: "A", time: 1 })
    a.endStep()
    a.addStroke(key, highlighter)
    a.endStep()
    a.replaceStrokes(key, new Map([[highlighter.id, strokeCopy(highlighter, { color: "#ff0000" })]]))
    a.endStep()
    expect(a.strokes(key)[0]).toMatchObject({ tool: "highlighter", color: "#ff0000", width: 12 })
    a.undoManager.undo()
    expect(a.strokes(key)[0]).toMatchObject({ tool: "highlighter", color: "#ffd400" })
  })

  it("duplicates as one undo step", () => {
    const { a } = pair()
    const strokes = seed(a, [10, 20])
    a.endStep()
    a.addStrokes(
      key,
      strokes.map((s) => transformStroke(s, moveTransform(strokeBounds(s), 16, 16, PAGE))),
    )
    a.endStep()
    expect(a.strokes(key)).toHaveLength(4)
    expect(ys(a)).toEqual([10, 20, 26, 36])
    a.undoManager.undo()
    expect(ys(a)).toEqual([10, 20])
  })

  it("deletes as one undo step", () => {
    const { a } = pair()
    const strokes = seed(a, [10, 20, 30])
    a.endStep()
    a.replaceStrokes(key, new Map(strokes.slice(0, 2).map((s) => [s.id, null])))
    a.endStep()
    expect(ys(a)).toEqual([30])
    a.undoManager.undo()
    expect(ys(a)).toEqual([10, 20, 30])
  })

  it("never puts a stroke on the undo stack that came from the other device", () => {
    const { a, b } = pair()
    const [mine] = seed(a, [10]) as [StrokeItem]
    // B moves the stroke of A. A sees it as a remote change.
    b.endStep()
    b.replaceStrokes(key, new Map([[mine.id, transformStroke(mine, moveTransform(strokeBounds(mine), 0, 200, PAGE))]]))
    b.endStep()
    expect(ys(a)).toEqual([210])
    // The undo of A removes only what A wrote. The moved stroke of B stays.
    a.undoManager.undo()
    expect(ys(a)).toEqual([210])
    expect(a.undoManager.canUndo()).toBe(false)
    expect(ys(b)).toEqual([210])
  })

  it("skips a stroke that another device erased and never brings it back", () => {
    const { a, b } = pair()
    const [x, y] = seed(a, [10, 20]) as [StrokeItem, StrokeItem]
    b.endStep()
    b.replaceStrokes(key, new Map([[x.id, null]]))
    b.endStep()
    expect(ys(a)).toEqual([20])
    // A still holds `x` in its selection and moves both.
    a.endStep()
    const next = a.replaceStrokes(
      key,
      new Map([x, y].map((s) => [s.id, transformStroke(s, moveTransform(strokeBounds(s), 0, 50, PAGE))])),
    )
    a.endStep()
    expect(next).toHaveLength(1)
    expect(ys(a)).toEqual([70])
    expect(ys(b)).toEqual([70])
  })

  it("writes nothing when no id is found", () => {
    const { a } = pair()
    seed(a, [10])
    expect(a.replaceStrokes(key, new Map([["nothing", null]]))).toEqual([])
    expect(ys(a)).toEqual([10])
    a.addStrokes(key, [])
    expect(ys(a)).toEqual([10])
  })
})

describe("merge of lasso actions from two devices", () => {
  it("keeps both copies when two devices move the same stroke offline", () => {
    const { a, b, offline, online } = pair()
    const [only] = seed(a, [100]) as [StrokeItem]
    offline()
    a.endStep()
    a.replaceStrokes(key, new Map([[only.id, transformStroke(only, moveTransform(strokeBounds(only), 0, 100, PAGE))]]))
    a.endStep()
    b.endStep()
    b.replaceStrokes(key, new Map([[only.id, transformStroke(only, moveTransform(strokeBounds(only), 0, 300, PAGE))]]))
    b.endStep()
    online()
    // No stroke is lost: both moved copies stay, the old one is gone.
    expect(ys(a).sort((p, q) => p - q)).toEqual([200, 400])
    expect(ys(b).sort((p, q) => p - q)).toEqual([200, 400])
  })

  it("keeps the moved stroke when one device erases it while the other moves it", () => {
    const { a, b, offline, online } = pair()
    const [only] = seed(a, [100]) as [StrokeItem]
    offline()
    a.endStep()
    a.replaceStrokes(key, new Map([[only.id, null]]))
    a.endStep()
    b.endStep()
    b.replaceStrokes(key, new Map([[only.id, transformStroke(only, moveTransform(strokeBounds(only), 0, 100, PAGE))]]))
    b.endStep()
    online()
    expect(ys(a)).toEqual([200])
    expect(ys(b)).toEqual([200])
  })

  it("keeps every stroke when a device draws while another one moves a selection", () => {
    const { a, b, offline, online } = pair()
    const strokes = seed(a, [10, 20, 30])
    offline()
    a.endStep()
    a.replaceStrokes(key, new Map(strokes.map((s) => [s.id, transformStroke(s, moveTransform(strokeBounds(s), 0, 100, PAGE))])))
    a.endStep()
    b.endStep()
    b.addStroke(key, line(500))
    b.endStep()
    online()
    expect(ys(a).sort((p, q) => p - q)).toEqual([110, 120, 130, 500])
    expect(ys(b).sort((p, q) => p - q)).toEqual([110, 120, 130, 500])
  })
})
