import { describe, expect, it } from "vitest"
import * as Y from "yjs"
import { asEntry, asOutcome, asRequest, diagramKey, groupEntries, readEntries, readOutcome, readRequests, entryMap, requestMap, resultMap, sceneText, sha256Of, textBytes, type DiagramEntry } from "../src/diagrams/diagram-model"
import { applyOutcome, edit, keepMine, markSent, remoteVersion, rowNote, save, startDraft } from "../src/diagrams/save-state"

const sha = (letter: string): string => letter.repeat(64)

function entry(over: Partial<DiagramEntry> = {}): DiagramEntry {
  return { key: "m|/p|s", mac: "m", project: "p", path: "/p", slug: "s", title: "T", version: 3, time: 10, drawn: true, sha: sha("a"), pic: "", ...over }
}

describe("save state of a diagram edit", () => {
  it("goes from editing to queued to sent to done", () => {
    let draft = startDraft("k", 3, "{a}", 1)
    expect(draft.stage).toBe("editing")
    draft = edit(draft, "{b}", 2)
    draft = save(draft, "r1", sha("b"), "", 3)
    expect(draft).toMatchObject({ stage: "queued", requestId: "r1", base: 3, keep: false })
    draft = markSent(draft, "r1")
    expect(draft.stage).toBe("sent")
    expect(rowNote(draft)).toBe("Not saved yet")
    expect(applyOutcome(draft, "r1", { state: "saved", version: 4, time: 5 }, 6)).toBeNull()
  })

  it("keeps an edit made after the Save on top of the saved version", () => {
    let draft = save(startDraft("k", 3, "{a}", 1), "r1", sha("a"), "", 2)
    draft = edit(markSent(draft, "r1"), "{c}", 3)
    expect(draft.later).toBe(true)
    const next = applyOutcome(draft, "r1", { state: "saved", version: 4, time: 5 }, 6)
    expect(next).toMatchObject({ stage: "editing", base: 4, scene: "{c}", requestId: "" })
  })

  it("shows a clash when the diagram changed during the edit, and Keep mine saves over it", () => {
    let draft = edit(startDraft("k", 3, "{a}", 1), "{b}", 2)
    expect(remoteVersion(draft, 3)).toBe(draft)
    draft = remoteVersion(draft, 4)
    expect(draft).toMatchObject({ stage: "clash", current: 4 })
    expect(save(draft, "r1", sha("b"), "", 3)).toBe(draft)
    draft = keepMine(draft, "r2", sha("b"), "", 4)
    expect(draft).toMatchObject({ stage: "queued", base: 4, keep: true, requestId: "r2", scene: "{b}" })
  })

  it("turns a conflict answer of the bridge into a clash", () => {
    const draft = markSent(save(startDraft("k", 3, "{a}", 1), "r1", sha("a"), "", 2), "r1")
    const clash = applyOutcome(draft, "r1", { state: "conflict", current: 5, time: 4 }, 5)
    expect(clash).toMatchObject({ stage: "clash", current: 5 })
    expect(rowNote(clash)).toContain("Changed on another screen")
  })

  it("keeps the request open while no OpenChamber runs, then finishes", () => {
    const sent = markSent(save(startDraft("k", 3, "{a}", 1), "r1", sha("a"), "", 2), "r1")
    const waiting = applyOutcome(sent, "r1", { state: "waiting", reason: "No OpenChamber runs for this project.", time: 3 }, 3)
    expect(waiting).toMatchObject({ stage: "sent", waiting: true })
    expect(rowNote(waiting)).toBe("Not saved yet")
    expect(applyOutcome(waiting as NonNullable<typeof waiting>, "r1", { state: "saved", version: 4, time: 9 }, 9)).toBeNull()
  })

  it("shows the reason of a refused save and allows a new Save", () => {
    const sent = markSent(save(startDraft("k", 3, "{a}", 1), "r1", sha("a"), "", 2), "r1")
    const failed = applyOutcome(sent, "r1", { state: "failed", reason: "OpenChamber answered HTTP 400.", time: 3 }, 3)
    expect(rowNote(failed)).toBe("Not saved: OpenChamber answered HTTP 400.")
    expect(save(failed as NonNullable<typeof failed>, "r2", sha("a"), "", 4)).toMatchObject({ stage: "queued", requestId: "r2", base: 3 })
  })

  it("ignores the answer of an old request", () => {
    const sent = markSent(save(startDraft("k", 3, "{a}", 1), "r2", sha("a"), "", 2), "r2")
    expect(applyOutcome(sent, "r1", { state: "saved", version: 4, time: 5 }, 6)).toBe(sent)
  })

  it("shows no note for a diagram with no draft", () => {
    expect(rowNote(null)).toBe("")
  })
})

describe("diagram room model", () => {
  it("accepts only well formed values", () => {
    expect(asEntry(entry())).not.toBeNull()
    expect(asEntry({ ...entry(), sha: "zz" })).toBeNull()
    expect(asEntry(null)).toBeNull()
    expect(asRequest({ id: "r", key: "k", mac: "m", base: 1, sha: sha("a"), pic: "", device: "iPad", time: 1, keep: false })).not.toBeNull()
    expect(asRequest({ id: "r", key: "k" })).toBeNull()
    expect(asOutcome({ state: "saved", version: 2, time: 1 })).toEqual({ state: "saved", version: 2, time: 1 })
    expect(asOutcome({ state: "saved", time: 1 })).toBeNull()
    expect(asOutcome({ state: "maybe", time: 1 })).toBeNull()
  })

  it("reads entries, requests and results from the doc maps", () => {
    const doc = new Y.Doc()
    entryMap(doc).set("a", entry({ key: "a" }))
    entryMap(doc).set("bad", { nope: true })
    requestMap(doc).set("r2", { id: "r2", key: "a", mac: "m", base: 1, sha: sha("a"), pic: "", device: "d", time: 2, keep: false })
    requestMap(doc).set("r1", { id: "r1", key: "a", mac: "m", base: 1, sha: sha("a"), pic: "", device: "d", time: 1, keep: false })
    resultMap(doc).set("r1", { state: "waiting", reason: "x", time: 3 })
    expect(readEntries(doc).map((e) => e.key)).toEqual(["a"])
    expect(readRequests(doc).map((r) => r.id)).toEqual(["r1", "r2"])
    expect(readOutcome(doc, "r1")).toMatchObject({ state: "waiting" })
    expect(readOutcome(doc, "r2")).toBeNull()
  })

  it("groups by Mac, then project, then diagram with the newest first", () => {
    const groups = groupEntries([
      entry({ key: "1", mac: "Mini", path: "/b", project: "beta", slug: "x", time: 1 }),
      entry({ key: "2", mac: "Book", path: "/a", project: "alpha", slug: "y", time: 1 }),
      entry({ key: "3", mac: "Book", path: "/a", project: "alpha", slug: "z", time: 9 }),
    ])
    expect(groups.map((g) => g.mac)).toEqual(["Book", "Mini"])
    expect(groups[0]?.projects[0]?.diagrams.map((d) => d.slug)).toEqual(["z", "y"])
  })

  it("makes a stable key and a stable scene hash", async () => {
    expect(diagramKey("m", "/p", "s")).toBe("m|/p|s")
    const scene = { type: "excalidraw", elements: [{ id: "a", type: "rectangle" }] }
    expect(await sha256Of(textBytes(sceneText(scene)))).toBe(await sha256Of(textBytes(sceneText(JSON.parse(sceneText(scene))))))
    expect(await sha256Of(textBytes("abc"))).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad")
  })
})
