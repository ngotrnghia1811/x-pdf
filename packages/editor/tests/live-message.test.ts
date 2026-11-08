import { describe, expect, it } from "vitest"
import { RemoteLiveStrokes, liveMessage, readLiveMessage } from "../src/sync/live-message"
import { syncState } from "../src/sync/sync-status"

const stroke = { id: "s1", page: "page-2", tool: "pen" as const, color: "#1f4fbf", width: 2 }

describe("live message", () => {
  it("rounds the points to 0.01 page units", () => {
    expect(liveMessage(stroke, 0, [1.23456, 7.891]).pts).toEqual([1.23, 7.89])
  })

  it("reads only a valid live field", () => {
    expect(readLiveMessage({ live: liveMessage(stroke, 0, [1, 2]) })).toMatchObject({ id: "s1", page: "page-2" })
    expect(readLiveMessage({})).toBeNull()
    expect(readLiveMessage({ live: null })).toBeNull()
    expect(readLiveMessage({ live: { ...liveMessage(stroke, 0, [1, 2]), tool: "laser" } })).toBeNull()
    expect(readLiveMessage({ live: { ...liveMessage(stroke, 0, [1]) } })).toBeNull()
    expect(readLiveMessage({ live: { ...liveMessage(stroke, 0, [1, 2]), page: 0 } })).toBeNull()
    expect(readLiveMessage({ live: { ...liveMessage(stroke, 0, [1, 2]), page: "../x" } })).toBeNull()
  })

  it("names the page by its key, also for an added page", () => {
    const added = { ...stroke, page: "page-qwertyuiopas" }
    expect(readLiveMessage({ live: liveMessage(added, 0, [1, 2]) })?.page).toBe("page-qwertyuiopas")
  })

  it("reads the page number of x-pdf before unit 1.5", () => {
    expect(readLiveMessage({ live: { ...liveMessage(stroke, 0, [1, 2]), page: 3 } })?.page).toBe("page-3")
  })
})

describe("remote live strokes", () => {
  it("adds each point once, also when a message repeats points", () => {
    const remote = new RemoteLiveStrokes()
    expect(remote.apply(7, liveMessage(stroke, 0, [1, 1, 2, 2]), 0)).toBe(true)
    expect(remote.apply(7, liveMessage(stroke, 2, [3, 3]), 10)).toBe(true)
    // The keep-alive message of a resting pen adds nothing.
    expect(remote.apply(7, liveMessage(stroke, 3, []), 20)).toBe(false)
    // A repeated message adds nothing.
    expect(remote.apply(7, liveMessage(stroke, 2, [3, 3]), 30)).toBe(false)
    expect(remote.list()[0]?.points).toEqual([1, 1, 2, 2, 3, 3])
  })

  it("takes a new width while the pen rests (hold to grow)", () => {
    const remote = new RemoteLiveStrokes()
    remote.apply(7, liveMessage({ ...stroke, tool: "highlighter", width: 12 }, 0, [1, 1]), 0)
    expect(remote.apply(7, liveMessage({ ...stroke, tool: "highlighter", width: 20 }, 1, []), 10)).toBe(true)
    expect(remote.list()[0]?.width).toBe(20)
    expect(remote.apply(7, liveMessage({ ...stroke, tool: "highlighter", width: 20 }, 1, []), 20)).toBe(false)
  })

  it("starts a new stroke for a new id, and ends it on null", () => {
    const remote = new RemoteLiveStrokes()
    remote.apply(7, liveMessage(stroke, 0, [1, 1]), 0)
    remote.apply(7, liveMessage({ ...stroke, id: "s2" }, 0, [5, 5]), 1)
    expect(remote.list().map((s) => [s.id, s.points])).toEqual([["s2", [5, 5]]])
    expect(remote.apply(7, null, 2)).toBe(true)
    expect(remote.size).toBe(0)
  })

  it("drops a stroke after 2 s with no message, and a saved stroke at once", () => {
    const remote = new RemoteLiveStrokes(2000)
    remote.apply(1, liveMessage(stroke, 0, [1, 1]), 0)
    remote.apply(2, liveMessage({ ...stroke, id: "s9" }, 0, [1, 1]), 1500)
    expect(remote.expire(2001)).toBe(true)
    expect(remote.list().map((s) => s.id)).toEqual(["s9"])
    expect(remote.removeSaved((s) => s.id === "s9")).toBe(true)
    expect(remote.size).toBe(0)
  })
})

describe("sync status", () => {
  it("says Offline, Syncing or Synced", () => {
    expect(syncState({ connected: false, synced: false, busy: false })).toBe("offline")
    expect(syncState({ connected: true, synced: false, busy: false })).toBe("syncing")
    expect(syncState({ connected: true, synced: true, busy: true })).toBe("syncing")
    expect(syncState({ connected: true, synced: true, busy: false })).toBe("synced")
  })
})
