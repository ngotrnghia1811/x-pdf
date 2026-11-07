import { describe, expect, it } from "vitest"
import * as Y from "yjs"
import { InkDoc, pageKey } from "../src/ink/ink-doc"
import { makeStroke, strokePoints } from "../src/ink/stroke-model"

function line(device: string, y: number) {
  return makeStroke({ tool: "pen", color: "#000000", width: 2, points: [10, y, 100, y], device, time: 1 })
}

// Two devices that send each update to the other at once, like the hub of
// unit 1.2. The origin of a remote update is "remote".
function pair() {
  const docA = new Y.Doc()
  const docB = new Y.Doc()
  docA.on("update", (update: Uint8Array, origin: unknown) => {
    if (origin !== "remote") Y.applyUpdate(docB, update, "remote")
  })
  docB.on("update", (update: Uint8Array, origin: unknown) => {
    if (origin !== "remote") Y.applyUpdate(docA, update, "remote")
  })
  return { a: new InkDoc(docA, 3), b: new InkDoc(docB, 3) }
}

describe("ink document and undo", () => {
  it("never undoes the stroke of the other device", () => {
    const { a, b } = pair()
    a.endStep()
    a.addStroke(pageKey(1), line("A", 10))
    a.endStep()
    b.endStep()
    b.addStroke(pageKey(1), line("B", 50))
    b.endStep()
    expect(a.strokes(pageKey(1)).length).toBe(2)
    a.undoManager.undo()
    expect(a.strokes(pageKey(1)).map((s) => s.dev)).toEqual(["B"])
    expect(b.strokes(pageKey(1)).map((s) => s.dev)).toEqual(["B"])
    // Nothing more to undo on A: the stroke of B stays.
    a.undoManager.undo()
    expect(a.strokes(pageKey(1)).map((s) => s.dev)).toEqual(["B"])
    a.undoManager.redo()
    expect(a.strokes(pageKey(1)).map((s) => s.dev).sort()).toEqual(["A", "B"])
  })

  it("makes each stroke one undo step", () => {
    const { a } = pair()
    for (const y of [10, 20, 30]) {
      a.endStep()
      a.addStroke(pageKey(2), line("A", y))
      a.endStep()
    }
    a.undoManager.undo()
    expect(a.strokes(pageKey(2)).length).toBe(2)
  })

  it("makes one eraser drag one undo step", () => {
    const { a } = pair()
    for (const y of [10, 20, 30]) {
      a.endStep()
      a.addStroke(pageKey(1), line("A", y))
      a.endStep()
    }
    a.endStep()
    expect(a.eraseWhole(pageKey(1), { ax: 50, ay: 5, bx: 50, by: 15, radius: 1 })).toBe(1)
    expect(a.eraseWhole(pageKey(1), { ax: 50, ay: 15, bx: 50, by: 25, radius: 1 })).toBe(1)
    a.endStep()
    expect(a.strokes(pageKey(1)).length).toBe(1)
    a.undoManager.undo()
    expect(a.strokes(pageKey(1)).length).toBe(3)
  })

  it("splits a stroke in place with the part eraser", () => {
    const { a, b } = pair()
    a.addStroke(pageKey(1), line("A", 10))
    a.addStroke(pageKey(1), line("A", 90))
    a.endStep()
    expect(a.erasePart(pageKey(1), { ax: 50, ay: 0, bx: 50, by: 20, radius: 2 })).toBe(1)
    a.endStep()
    const strokes = b.strokes(pageKey(1))
    expect(strokes.length).toBe(3)
    // The two pieces sit where the cut stroke was, before the second stroke.
    expect(strokePoints(strokes[0]!)[1]).toBe(10)
    expect(strokePoints(strokes[1]!)[1]).toBe(10)
    expect(strokePoints(strokes[2]!)[1]).toBe(90)
    a.undoManager.undo()
    expect(b.strokes(pageKey(1)).length).toBe(2)
  })

  it("keeps the strokes of both devices after offline work", () => {
    const docA = new Y.Doc()
    const docB = new Y.Doc()
    const a = new InkDoc(docA, 1)
    const b = new InkDoc(docB, 1)
    a.addStroke(pageKey(1), line("A", 10))
    b.addStroke(pageKey(1), line("B", 20))
    Y.applyUpdate(docA, Y.encodeStateAsUpdate(docB), "remote")
    Y.applyUpdate(docB, Y.encodeStateAsUpdate(docA), "remote")
    expect(a.strokes(pageKey(1)).length).toBe(2)
    expect(b.strokes(pageKey(1)).map((s) => s.id)).toEqual(a.strokes(pageKey(1)).map((s) => s.id))
  })
})
