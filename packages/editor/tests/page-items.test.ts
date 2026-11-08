import { describe, expect, it } from "vitest"
import * as Y from "yjs"
import { InkDoc, pageKey } from "../src/ink/ink-doc"
import { LOCAL_ORIGIN } from "../src/ink/local-origin"
import { readItem } from "../src/ink/page-items"
import { inkKey } from "../src/pages/page-id"
import { PageList } from "../src/pages/page-list"

const KEY = pageKey(1)

function pair(): { a: InkDoc; b: InkDoc; sync: () => void } {
  const a = new InkDoc(new Y.Doc(), 2)
  const b = new InkDoc(new Y.Doc(), 2)
  // WHY a remote origin: the update of the other device must not enter the undo stack.
  const sync = (): void => {
    const toB = Y.encodeStateAsUpdate(a.doc, Y.encodeStateVector(b.doc))
    const toA = Y.encodeStateAsUpdate(b.doc, Y.encodeStateVector(a.doc))
    Y.applyUpdate(b.doc, toB, "remote")
    Y.applyUpdate(a.doc, toA, "remote")
  }
  return { a, b, sync }
}

describe("item store", () => {
  it("adds a text box with its text and reads it back", () => {
    const ink = new InkDoc(new Y.Doc(), 1)
    const id = ink.items.addText(KEY, { x: 10, y: 20, w: 200, size: 14, color: "#112233", text: "Xin chào" })
    const item = ink.items.get(KEY, id)
    expect(item).toMatchObject({ kind: "text", x: 10, y: 20, w: 200, size: 14, color: "#112233", text: "Xin chào", boxes: [] })
    expect(ink.items.list(KEY).map((i) => i.id)).toEqual([id])
  })

  it("adds a comment and a text highlight", () => {
    const ink = new InkDoc(new Y.Doc(), 1)
    const note = ink.items.addNote(KEY, { x: 5, y: 6, text: "check" })
    const hl = ink.items.addHighlight(KEY, { boxes: [1, 2, 30, 12, 40, 2, 20, 12], color: "#ffee00", text: "two words" })
    expect(ink.items.get(KEY, note)).toMatchObject({ kind: "note", x: 5, y: 6, text: "check" })
    expect(ink.items.get(KEY, hl)).toMatchObject({ kind: "hl", color: "#ffee00", text: "two words", boxes: [1, 2, 30, 12, 40, 2, 20, 12] })
    expect(ink.items.text(KEY, hl)).toBeNull()
  })

  it("keeps the order of the items that one action adds", () => {
    const ink = new InkDoc(new Y.Doc(), 1)
    const source = ["one", "two", "three"].map((text, i) => ({ id: String(i), kind: "note" as const, t: i, x: i, y: 0, w: 0, size: 0, color: "#000000", text, boxes: [] }))
    ink.items.addCopies(KEY, source)
    expect(ink.items.list(KEY).map((i) => i.text)).toEqual(["one", "two", "three"])
  })

  it("changes the fields and removes an item in one step", () => {
    const ink = new InkDoc(new Y.Doc(), 1)
    const a = ink.items.addText(KEY, { x: 0, y: 0, w: 100, size: 14, color: "#000000" })
    const b = ink.items.addText(KEY, { x: 0, y: 0, w: 100, size: 14, color: "#000000" })
    ink.items.update(
      KEY,
      new Map([
        [a, { x: 50, color: "#ff0000" }],
        [b, null],
      ]),
    )
    expect(ink.items.get(KEY, a)).toMatchObject({ x: 50, color: "#ff0000" })
    expect(ink.items.get(KEY, b)).toBeNull()
  })

  it("skips an item that is not there", () => {
    const ink = new InkDoc(new Y.Doc(), 1)
    expect(ink.items.update(KEY, new Map([["nothing", { x: 1 }]]))).toBe(false)
  })

  it("undoes and redoes an add, a move and a delete, one step each", () => {
    const ink = new InkDoc(new Y.Doc(), 1)
    ink.endStep()
    const id = ink.items.addText(KEY, { x: 0, y: 0, w: 100, size: 14, color: "#000000", text: "a" })
    ink.endStep()
    ink.items.update(KEY, new Map([[id, { x: 40 }]]))
    ink.endStep()
    ink.items.remove(KEY, id)
    ink.endStep()
    expect(ink.items.get(KEY, id)).toBeNull()
    ink.undoManager.undo()
    expect(ink.items.get(KEY, id)).toMatchObject({ x: 40, text: "a" })
    ink.undoManager.undo()
    expect(ink.items.get(KEY, id)).toMatchObject({ x: 0 })
    ink.undoManager.undo()
    expect(ink.items.get(KEY, id)).toBeNull()
    ink.undoManager.redo()
    expect(ink.items.get(KEY, id)).toMatchObject({ x: 0, text: "a" })
  })

  it("makes the typing of one edit session one undo step", () => {
    const ink = new InkDoc(new Y.Doc(), 1)
    const id = ink.items.addText(KEY, { x: 0, y: 0, w: 100, size: 14, color: "#000000" })
    ink.endStep()
    const text = ink.items.text(KEY, id) as Y.Text
    ink.doc.transact(() => text.insert(0, "Hel"), LOCAL_ORIGIN)
    ink.doc.transact(() => text.insert(3, "lo"), LOCAL_ORIGIN)
    ink.endStep()
    expect(text.toString()).toBe("Hello")
    ink.undoManager.undo()
    expect(text.toString()).toBe("")
    ink.undoManager.redo()
    expect(text.toString()).toBe("Hello")
  })

  it("never undoes an item that another device added", () => {
    const { a, b, sync } = pair()
    b.items.addNote(KEY, { x: 1, y: 1, text: "from b" })
    sync()
    expect(a.items.list(KEY)).toHaveLength(1)
    expect(a.undoManager.canUndo()).toBe(false)
  })
})

describe("items merge between devices", () => {
  it("keeps the items that two devices add while apart", () => {
    const { a, b, sync } = pair()
    a.items.addText(KEY, { x: 1, y: 1, w: 100, size: 14, color: "#000000", text: "from a" })
    b.items.addText(KEY, { x: 2, y: 2, w: 100, size: 14, color: "#000000", text: "from b" })
    sync()
    for (const ink of [a, b]) expect(ink.items.list(KEY).map((i) => i.text).sort()).toEqual(["from a", "from b"])
  })

  it("merges the typing of two devices in the same box", () => {
    const { a, b, sync } = pair()
    const id = a.items.addText(KEY, { x: 0, y: 0, w: 100, size: 14, color: "#000000", text: "abc" })
    sync()
    const ta = a.items.text(KEY, id) as Y.Text
    const tb = b.items.text(KEY, id) as Y.Text
    a.doc.transact(() => ta.insert(0, "X"), LOCAL_ORIGIN)
    b.doc.transact(() => tb.insert(3, "Y"), LOCAL_ORIGIN)
    sync()
    expect(ta.toString()).toBe("XabcY")
    expect(tb.toString()).toBe("XabcY")
  })

  it("keeps a deleted item deleted when the other device edits it", () => {
    const { a, b, sync } = pair()
    const id = a.items.addText(KEY, { x: 0, y: 0, w: 100, size: 14, color: "#000000", text: "gone" })
    sync()
    a.items.remove(KEY, id)
    b.items.update(KEY, new Map([[id, { x: 99 }]]))
    b.doc.transact(() => (b.items.text(KEY, id) as Y.Text).insert(4, "!"), LOCAL_ORIGIN)
    sync()
    expect(a.items.get(KEY, id)).toBeNull()
    expect(b.items.get(KEY, id)).toBeNull()
  })

  it("keeps both moves of one item as the last write", () => {
    const { a, b, sync } = pair()
    const id = a.items.addNote(KEY, { x: 0, y: 0 })
    sync()
    a.items.update(KEY, new Map([[id, { x: 10 }]]))
    b.items.update(KEY, new Map([[id, { y: 20 }]]))
    sync()
    for (const ink of [a, b]) expect(ink.items.get(KEY, id)).toMatchObject({ x: 10, y: 20 })
  })
})

describe("copies", () => {
  it("copies items to another page with new ids and a fresh text", () => {
    const ink = new InkDoc(new Y.Doc(), 2)
    const id = ink.items.addText(KEY, { x: 3, y: 4, w: 120, size: 20, color: "#abcdef", text: "copy me" })
    const from = ink.items.list(KEY)
    const ids = ink.items.addCopies(pageKey(2), from)
    expect(ids).toHaveLength(1)
    expect(ids[0]).not.toBe(id)
    expect(ink.items.get(pageKey(2), ids[0] as string)).toMatchObject({ kind: "text", x: 3, y: 4, w: 120, size: 20, color: "#abcdef", text: "copy me" })
    ink.doc.transact(() => (ink.items.text(pageKey(2), ids[0] as string) as Y.Text).insert(0, ">"), LOCAL_ORIGIN)
    expect(ink.items.get(KEY, id)?.text).toBe("copy me")
  })
})

describe("readItem", () => {
  it("gives null for a map of another shape", () => {
    const doc = new Y.Doc()
    const map = doc.getMap<Y.Map<unknown>>("x")
    const bad = new Y.Map<unknown>()
    map.set("a", bad)
    bad.set("k", "banana")
    expect(readItem("a", bad)).toBeNull()
  })

  it("replaces a broken number and a broken color", () => {
    const doc = new Y.Doc()
    const map = doc.getMap<Y.Map<unknown>>("x")
    const odd = new Y.Map<unknown>()
    map.set("a", odd)
    odd.set("k", "text")
    odd.set("x", "far")
    odd.set("c", "red")
    expect(readItem("a", odd)).toMatchObject({ x: 0, color: "#000000" })
  })
})

describe("copy of a page", () => {
  const SIZE = { width: 400, height: 600 }

  it("carries the text boxes, the highlights and the comments, and one undo removes them", () => {
    const ink = new InkDoc(new Y.Doc(), 2)
    const list = new PageList(ink, [SIZE, SIZE], "a".repeat(64))
    ink.items.addText(KEY, { x: 1, y: 2, w: 100, size: 14, color: "#000000", text: "text box" })
    ink.items.addNote(KEY, { x: 9, y: 9, text: "a comment" })
    ink.items.addHighlight(KEY, { boxes: [0, 0, 10, 10], color: "#ffee00", text: "words" })
    ink.endStep()
    const [copy] = list.copyPages(["p1"], "p1")
    expect(copy).toBeDefined()
    const copied = ink.items.list(inkKey(copy as string))
    expect(copied.map((i) => i.kind).sort()).toEqual(["hl", "note", "text"])
    expect(copied.find((i) => i.kind === "text")?.text).toBe("text box")
    expect(copied.find((i) => i.kind === "note")?.text).toBe("a comment")
    // The source keeps its own items, with other ids.
    const ids = new Set(ink.items.list(KEY).map((i) => i.id))
    expect(copied.every((i) => !ids.has(i.id))).toBe(true)
    ink.undoManager.undo()
    expect(ink.items.list(inkKey(copy as string))).toHaveLength(0)
    expect(ink.items.list(KEY)).toHaveLength(3)
  })
})
