import { describe, expect, it } from "vitest"
import * as Y from "yjs"
import { planCleanup } from "../src/cleanup"
import { diagramBytes } from "../src/diagram-retention"
import { isRoomName } from "../src/room-name"

const sha = (letter: string): string => letter.repeat(64)

describe("diagram bytes retention", () => {
  it("names the scene and the picture of each entry and each request", () => {
    const doc = new Y.Doc()
    doc.getMap("entries").set("mac|/p|slug", { sha: sha("a"), pic: sha("b") })
    doc.getMap("entries").set("mac|/p|draft", { sha: "", pic: "" })
    doc.getMap("requests").set("r1", { sha: sha("c"), pic: sha("d") })
    doc.getMap("requests").set("r2", { sha: "not a hash", pic: 5 })
    expect([...diagramBytes(doc)].sort()).toEqual([sha("a"), sha("b"), sha("c"), sha("d")])
  })

  it("keeps a named scene when no PDF names it, even after the grace time", () => {
    const files = [
      { sha256: sha("a"), mtimeMs: 0 },
      { sha256: sha("e"), mtimeMs: 0 },
    ]
    const plan = planCleanup({ entries: new Map(), gone: new Map(), rooms: [], files, now: 100_000, graceMs: 10, keep: new Set([sha("a")]) })
    expect(plan.files).toEqual([sha("e")])
  })

  it("frees a scene again when the diagrams room no longer names it", () => {
    const doc = new Y.Doc()
    const entries = doc.getMap("entries")
    entries.set("k", { sha: sha("a"), pic: "" })
    expect(diagramBytes(doc).has(sha("a"))).toBe(true)
    entries.set("k", { sha: sha("b"), pic: "" })
    expect(diagramBytes(doc).has(sha("a"))).toBe(false)
  })

  it("accepts the diagrams room name", () => {
    expect(isRoomName("diagrams")).toBe(true)
    expect(isRoomName("diagrams/../x")).toBe(false)
  })
})
