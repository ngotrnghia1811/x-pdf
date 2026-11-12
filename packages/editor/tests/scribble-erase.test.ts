import { describe, expect, it } from "vitest"
import * as Y from "yjs"
import { parseScribbleErase } from "../src/app/prefs"
import { InkDoc, pageKey } from "../src/ink/ink-doc"
import { eraseByScribble, scribbleTargets } from "../src/ink/scribble-erase"
import { detectScribble } from "../src/ink/scribble-detect"
import { makeStroke, strokePoints, type StrokeItem } from "../src/ink/stroke-model"
import { E_LETTER, N_LETTER, SCALE, SEEDS, U_LETTER, W_LETTER, curve, polyline, scribble } from "./hand-paths"

// Unit 4.6: what a scribble deletes, and that the delete is one undo step of
// this device. Page units, at SCALE 1.3 CSS px for each page unit.

const key = pageKey(1)
const WIDTH = 2

function shift(points: number[], dx: number, dy: number): number[] {
  return points.map((v, i) => v + (i % 2 === 0 ? dx : dy))
}

function stroke(points: number[], tool: "pen" | "highlighter" = "pen"): StrokeItem {
  return makeStroke({ tool, color: "#000000", width: WIDTH, points, device: "A", time: 1 })
}

// A word of 4 short strokes: e, u, n, w. It fills x 97 to 198 and y 92 to 120.
function word(seed: number): StrokeItem[] {
  return [
    stroke(curve(E_LETTER, seed)),
    stroke(shift(curve(U_LETTER, seed + 1), 26, 0)),
    stroke(shift(curve(N_LETTER, seed + 2), 50, 0)),
    stroke(shift(curve(W_LETTER, seed + 3), 74, 0)),
  ]
}

// A scribble of 160 by 40 px over the word, as the pen sends it.
function overWord(seed: number): number[] {
  return scribble(seed, { passes: 6, extent: 160, band: 40, at: { x: 111, y: 118 } })
}

function ink(): InkDoc {
  return new InkDoc(new Y.Doc(), 2)
}

function put(doc: InkDoc, strokes: StrokeItem[]): void {
  for (const s of strokes) {
    doc.endStep()
    doc.addStroke(key, s)
    doc.endStep()
  }
}

const ids = (doc: InkDoc): string[] => doc.strokes(key).map((s) => s.id)
const kinds = (doc: InkDoc): string[] => doc.items.list(key).map((i) => i.kind)

describe("the Settings switch", () => {
  it("is on unless the user turned it off", () => {
    expect(parseScribbleErase(undefined)).toBe(true)
    expect(parseScribbleErase(null)).toBe(true)
    expect(parseScribbleErase(true)).toBe(true)
    expect(parseScribbleErase("false")).toBe(true)
    expect(parseScribbleErase(false)).toBe(false)
  })
})

describe("scribbleTargets", () => {
  it("takes the strokes of a word that lie under the scribble", () => {
    const strokes = word(1)
    const found = detectScribble(overWord(1), SCALE, WIDTH)
    expect(found).not.toBeNull()
    expect(scribbleTargets((found as NonNullable<typeof found>).area, strokes, []).strokes).toEqual(strokes.map((s) => s.id))
  })

  it("leaves a long line that the scribble only crosses", () => {
    const underline = stroke(polyline([[40, 106], [400, 106]], 3, 0.5))
    const found = detectScribble(overWord(2), SCALE, WIDTH)
    const targets = scribbleTargets((found as NonNullable<typeof found>).area, [underline, ...word(2)], [])
    expect(targets.strokes).not.toContain(underline.id)
    expect(targets.strokes).toHaveLength(4)
  })

  it("leaves a ring around the scribble, which the scribble does not touch", () => {
    const ring: number[] = []
    for (let i = 0; i <= 60; i++) ring.push(147 + 120 * Math.cos((i / 60) * 2 * Math.PI), 106 + 60 * Math.sin((i / 60) * 2 * Math.PI))
    const found = detectScribble(overWord(2), SCALE, WIDTH)
    expect(scribbleTargets((found as NonNullable<typeof found>).area, [stroke(ring)], []).strokes).toEqual([])
  })

  it("leaves a line below the scribble and a word far away", () => {
    const found = detectScribble(overWord(4), SCALE, WIDTH)
    const below = stroke(polyline([[100, 160], [200, 160]], 3, 0.5))
    const far = stroke(shift(curve(E_LETTER, 7), 0, 300))
    expect(scribbleTargets((found as NonNullable<typeof found>).area, [below, far], []).strokes).toEqual([])
  })

  it("takes a highlighter stroke like a pen stroke", () => {
    const found = detectScribble(overWord(5), SCALE, WIDTH)
    const marker = stroke(polyline([[100, 104], [190, 104]], 3, 0.5), "highlighter")
    expect(scribbleTargets((found as NonNullable<typeof found>).area, [marker], []).strokes).toEqual([marker.id])
  })
})

describe("eraseByScribble", () => {
  it("deletes the four strokes of a word and keeps no scribble", () => {
    for (const seed of SEEDS) {
      const doc = ink()
      put(doc, word(seed))
      expect(eraseByScribble(doc, key, overWord(seed), SCALE, WIDTH), `seed ${seed}`).toBe(true)
      expect(doc.strokes(key), `seed ${seed}`).toHaveLength(0)
    }
  })

  it("keeps the long underline and the text on the other lines", () => {
    const doc = ink()
    const underline = stroke(polyline([[40, 106], [400, 106]], 3, 0.5))
    const other = stroke(shift(curve(E_LETTER, 7), 0, 300))
    put(doc, [underline, ...word(1), other])
    expect(eraseByScribble(doc, key, overWord(1), SCALE, WIDTH)).toBe(true)
    expect(ids(doc)).toEqual([underline.id, other.id])
  })

  it("deletes a highlight under the scribble and keeps the others", () => {
    const doc = ink()
    put(doc, word(1))
    const under = doc.items.addHighlight(key, { boxes: [97, 92, 40, 28, 140, 92, 58, 28], color: "#ffe066", text: "eu nw" })
    const wholeLine = doc.items.addHighlight(key, { boxes: [40, 90, 360, 32], color: "#ffe066", text: "a long line" })
    const far = doc.items.addHighlight(key, { boxes: [300, 400, 80, 14], color: "#ffe066", text: "far" })
    expect(eraseByScribble(doc, key, overWord(1), SCALE, WIDTH)).toBe(true)
    expect(doc.items.list(key).map((i) => i.id).sort()).toEqual([wholeLine, far].sort())
    expect(doc.items.get(key, under)).toBeNull()
  })

  it("deletes a highlight even when it is the only thing under the scribble", () => {
    const doc = ink()
    const under = doc.items.addHighlight(key, { boxes: [97, 92, 100, 28], color: "#ffe066", text: "word" })
    expect(eraseByScribble(doc, key, overWord(2), SCALE, WIDTH)).toBe(true)
    expect(doc.items.get(key, under)).toBeNull()
  })

  it("keeps a text box, a comment and a picture under the scribble", () => {
    const doc = ink()
    put(doc, word(1))
    doc.items.addText(key, { x: 100, y: 92, w: 90, size: 14, color: "#000000", text: "typed" })
    doc.items.addNote(key, { x: 150, y: 100, text: "a comment" })
    doc.items.addPicture(key, { sha256: "a".repeat(64), crop: [0, 0, 1, 1], device: "A", x: 110, y: 90, w: 80, h: 30, naturalWidth: 80, naturalHeight: 30 })
    expect(eraseByScribble(doc, key, overWord(1), SCALE, WIDTH)).toBe(true)
    expect(doc.strokes(key)).toHaveLength(0)
    expect(kinds(doc).sort()).toEqual(["note", "pic", "text"])
  })

  it("does nothing when only a text box, a comment or a picture lies under the scribble", () => {
    const doc = ink()
    doc.items.addText(key, { x: 100, y: 92, w: 90, size: 14, color: "#000000", text: "typed" })
    doc.items.addNote(key, { x: 150, y: 100, text: "a comment" })
    expect(eraseByScribble(doc, key, overWord(1), SCALE, WIDTH)).toBe(false)
    expect(kinds(doc).sort()).toEqual(["note", "text"])
  })

  it("does nothing over empty paper, so the caller keeps the scribble", () => {
    const doc = ink()
    put(doc, [stroke(shift(curve(E_LETTER, 7), 0, 300))])
    const before = doc.undoManager.undoStack.length
    expect(eraseByScribble(doc, key, overWord(3), SCALE, WIDTH)).toBe(false)
    expect(doc.strokes(key)).toHaveLength(1)
    expect(doc.undoManager.undoStack.length).toBe(before)
  })

  it("does nothing for a stroke that is not a scribble", () => {
    const doc = ink()
    put(doc, word(1))
    expect(eraseByScribble(doc, key, polyline([[90, 106], [210, 106]], 3), SCALE, WIDTH)).toBe(false)
    expect(doc.strokes(key)).toHaveLength(4)
  })

  it("brings back everything with one undo, and deletes it again with redo", () => {
    const doc = ink()
    const strokes = word(1)
    put(doc, strokes)
    const under = doc.items.addHighlight(key, { boxes: [97, 92, 100, 28], color: "#ffe066", text: "word" })
    doc.endStep()
    const steps = doc.undoManager.undoStack.length
    expect(eraseByScribble(doc, key, overWord(1), SCALE, WIDTH)).toBe(true)
    expect(doc.undoManager.undoStack.length).toBe(steps + 1)
    expect(doc.strokes(key)).toHaveLength(0)
    expect(doc.items.get(key, under)).toBeNull()
    doc.undoManager.undo()
    expect(ids(doc).sort()).toEqual(strokes.map((s) => s.id).sort())
    expect(doc.items.get(key, under)).not.toBeNull()
    expect(strokePoints(doc.strokes(key)[0] as StrokeItem).length).toBeGreaterThan(10)
    doc.undoManager.redo()
    expect(doc.strokes(key)).toHaveLength(0)
    expect(doc.items.get(key, under)).toBeNull()
  })

  it("never puts a stroke of the other device on the undo stack", () => {
    const docA = new Y.Doc()
    const docB = new Y.Doc()
    docA.on("update", (update: Uint8Array, origin: unknown) => {
      if (origin !== "remote") Y.applyUpdate(docB, update, "remote")
    })
    docB.on("update", (update: Uint8Array, origin: unknown) => {
      if (origin !== "remote") Y.applyUpdate(docA, update, "remote")
    })
    const a = new InkDoc(docA, 2)
    const b = new InkDoc(docB, 2)
    const mine = word(1)
    put(a, mine)
    expect(eraseByScribble(a, key, overWord(1), SCALE, WIDTH)).toBe(true)
    expect(b.strokes(key)).toHaveLength(0)
    // B writes after the scribble. The undo of A must not remove it.
    const theirs = stroke(shift(curve(E_LETTER, 9), 0, 200))
    put(b, [theirs])
    a.undoManager.undo()
    expect(ids(a).sort()).toEqual([...mine.map((s) => s.id), theirs.id].sort())
    expect(ids(b).sort()).toEqual(ids(a).sort())
    a.undoManager.undo()
    expect(ids(a)).toContain(theirs.id)
    expect(a.undoManager.canUndo()).toBe(true)
  })

  it("erases ink that the other device wrote, and the other device sees it go", () => {
    const docA = new Y.Doc()
    const docB = new Y.Doc()
    docA.on("update", (update: Uint8Array, origin: unknown) => {
      if (origin !== "remote") Y.applyUpdate(docB, update, "remote")
    })
    docB.on("update", (update: Uint8Array, origin: unknown) => {
      if (origin !== "remote") Y.applyUpdate(docA, update, "remote")
    })
    const a = new InkDoc(docA, 2)
    const b = new InkDoc(docB, 2)
    put(b, word(1))
    expect(a.strokes(key)).toHaveLength(4)
    expect(eraseByScribble(a, key, overWord(1), SCALE, WIDTH)).toBe(true)
    expect(b.strokes(key)).toHaveLength(0)
    a.undoManager.undo()
    expect(b.strokes(key)).toHaveLength(4)
  })
})
