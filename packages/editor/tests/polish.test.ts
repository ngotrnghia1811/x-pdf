import { describe, expect, it } from "vitest"
import * as Y from "yjs"
import { foldText } from "../src/app/fold-text"
import { parseToolPrefs } from "../src/app/prefs"
import { SIZE_RANGES, clampSize, sizeText } from "../src/app/sizes"
import { clampUiScale, uiScaleText } from "../src/app/ui-scale"
import { CHANGE_WRITE_MS, ChangeStamp } from "../src/library/change-stamp"
import { Library } from "../src/library/library-model"
import { cleanTags, tintColor, toggleTag } from "../src/library/tags"
import { changeText, rowTime } from "../src/list/date-text"
import { findItems, isFinding } from "../src/list/find"
import { filterSettings, noMatchText } from "../src/settings/settings-filter"

// Unit 1.4: the pure parts of the slider, Lock, Settings and the file list.

const file = (lib: Library, name: string, groupId: string | null, sha = name): string => lib.addFile({ name, sha256: sha, size: 1, pageCount: 1, groupId }, 1000)

function okValue<T>(result: { ok: true; value: T } | { ok: false; reason: string }): T {
  if (!result.ok) throw new Error(result.reason)
  return result.value
}

describe("size ranges", () => {
  it("has the accepted ranges and defaults", () => {
    expect(SIZE_RANGES.pen).toMatchObject({ min: 0.4, max: 8, default: 2 })
    expect(SIZE_RANGES.highlighter).toMatchObject({ min: 4, max: 30, default: 12 })
    expect(SIZE_RANGES.eraser).toMatchObject({ min: 4, max: 40, default: 8 })
  })

  it("keeps an old saved size that fits and clamps one that does not", () => {
    expect(clampSize("pen", 3.5)).toBe(3.6)
    expect(clampSize("pen", 1)).toBe(1)
    expect(clampSize("pen", 0.1)).toBe(0.4)
    expect(clampSize("pen", 99)).toBe(8)
    expect(clampSize("pen", 1.3)).toBe(1.4)
    expect(clampSize("highlighter", 2)).toBe(4)
    expect(clampSize("highlighter", 18)).toBe(18)
    expect(clampSize("eraser", 100)).toBe(40)
    expect(clampSize("eraser", "big")).toBe(8)
    expect(clampSize("pen", Number.NaN)).toBe(2)
  })

  it("reads old saved tool prefs of unit 1.1", () => {
    const prefs = parseToolPrefs({ tool: "highlighter", eraserMode: "part", pen: { color: "#1f4fbf", width: 3.5 }, highlighter: { color: "#ffd60a", width: 18 } })
    expect(prefs.tool).toBe("highlighter")
    expect(prefs.pen).toEqual({ color: "#1f4fbf", width: 3.6 })
    expect(prefs.highlighter.width).toBe(18)
    expect(prefs.eraserSize).toBe(8)
    const fresh = parseToolPrefs(null)
    expect(fresh).toMatchObject({ tool: "pen", eraserMode: "whole", eraserSize: 8 })
    expect(fresh.pen.width).toBe(2)
    expect(fresh.highlighter.width).toBe(12)
    expect(parseToolPrefs({ pen: { color: "#bad", width: 2 } }).pen.color).toBe("#1a1a1a")
  })

  it("writes a size as short text", () => {
    expect(sizeText(2)).toBe("2")
    expect(sizeText(0.5)).toBe("0.5")
  })
})

describe("UI scale", () => {
  it("goes from 80% to 150% in steps of 10%", () => {
    expect(clampUiScale(1)).toBe(1)
    expect(clampUiScale(0.5)).toBe(0.8)
    expect(clampUiScale(2)).toBe(1.5)
    expect(clampUiScale(1.24)).toBe(1.2)
    expect(clampUiScale(0.8 + 0.1 + 0.1)).toBe(1)
    expect(clampUiScale("x")).toBe(1)
    expect(uiScaleText(1.3)).toBe("130%")
  })
})

describe("change stamp", () => {
  function fakeClock(): { now: number; timers: { at: number; run: () => void }[]; clock: { now(): number; later(ms: number, run: () => void): () => void }; advance(ms: number): void } {
    const state = {
      now: 0,
      timers: [] as { at: number; run: () => void }[],
      clock: {
        now: () => state.now,
        later: (ms: number, run: () => void) => {
          const timer = { at: state.now + ms, run }
          state.timers.push(timer)
          return () => (state.timers = state.timers.filter((t) => t !== timer))
        },
      },
      advance(ms: number) {
        state.now += ms
        const due = state.timers.filter((t) => t.at <= state.now)
        state.timers = state.timers.filter((t) => t.at > state.now)
        for (const t of due) t.run()
      },
    }
    return state
  }

  it("writes at most once per 60 s per file, and writes the last change at the end", () => {
    const writes: [string, number][] = []
    const c = fakeClock()
    const stamp = new ChangeStamp((id, time) => writes.push([id, time]), c.clock)
    c.now = 1000
    stamp.record("a")
    expect(writes).toEqual([["a", 1000]])
    for (let i = 0; i < 20; i++) {
      c.advance(1000)
      stamp.record("a")
    }
    expect(writes).toHaveLength(1)
    c.advance(CHANGE_WRITE_MS)
    expect(writes).toEqual([
      ["a", 1000],
      ["a", 21_000],
    ])
    c.advance(CHANGE_WRITE_MS * 3)
    expect(writes).toHaveLength(2)
  })

  it("keeps each file apart", () => {
    const writes: string[] = []
    const c = fakeClock()
    const stamp = new ChangeStamp((id) => writes.push(id), c.clock)
    stamp.record("a")
    stamp.record("b")
    stamp.record("a")
    expect(writes).toEqual(["a", "b"])
  })

  it("never moves the date of a file back", () => {
    const lib = new Library(new Y.Doc())
    const id = file(lib, "Notes", null)
    lib.markChanged(id, 5000)
    lib.markChanged(id, 4000)
    expect(lib.file(id)?.changedAt).toBe(5000)
    expect(rowTime(lib.file(id) as { changedAt: number | null; addedAt: number })).toBe(5000)
  })
})

describe("color tags", () => {
  it("adds, removes and keeps more than one, in a fixed order", () => {
    expect(toggleTag([], "blue")).toEqual(["blue"])
    expect(toggleTag(["blue"], "red")).toEqual(["red", "blue"])
    expect(toggleTag(["red", "blue"], "red")).toEqual(["blue"])
    expect(cleanTags(["gray", "pink", "red", "red", 3])).toEqual(["red", "gray"])
    expect(cleanTags("red")).toEqual([])
  })

  it("tints a row with the first tag in the fixed order, and a row with no tag not at all (Q-A 2:8.5)", () => {
    expect(tintColor([])).toBeNull()
    expect(tintColor(["blue"])).toBe("#007aff")
    // The order is the order of the colors, so the same tags always give the same tint.
    expect(tintColor(toggleTag(["blue"], "red"))).toBe("#ff3b30")
    expect(tintColor(cleanTags(["gray", "green"]))).toBe("#34c759")
  })

  it("stores tags on files and groups as a plain value", () => {
    const lib = new Library(new Y.Doc())
    const g = okValue(lib.createGroup("Work", null))
    const f = file(lib, "Notes", g)
    okValue(lib.setTags("file", f, ["green", "red"]))
    okValue(lib.setTags("group", g, ["purple"]))
    expect(lib.file(f)?.tags).toEqual(["red", "green"])
    expect(lib.group(g)?.tags).toEqual(["purple"])
    expect(lib.files.get(f)?.get("tags")).toEqual(["red", "green"])
    okValue(lib.setTags("file", f, []))
    expect(lib.file(f)?.tags).toEqual([])
    expect(lib.setTags("file", "nope", ["red"]).ok).toBe(false)
  })

  it("merges the tags of two devices", () => {
    const docA = new Y.Doc()
    const docB = new Y.Doc()
    const a = new Library(docA)
    const b = new Library(docB)
    const f1 = file(a, "One", null, "s1")
    const f2 = file(a, "Two", null, "s2")
    Y.applyUpdate(docB, Y.encodeStateAsUpdate(docA))
    // Different items on each device: both stay.
    a.setTags("file", f1, ["red"])
    b.setTags("file", f2, ["blue"])
    // The same item on both devices at the same time: one side stays.
    a.setTags("file", f2, ["green"])
    Y.applyUpdate(docB, Y.encodeStateAsUpdate(docA))
    Y.applyUpdate(docA, Y.encodeStateAsUpdate(docB))
    expect(a.file(f1)?.tags).toEqual(["red"])
    expect(b.file(f1)?.tags).toEqual(["red"])
    expect(a.file(f2)?.tags).toEqual(b.file(f2)?.tags)
    expect([["blue"], ["green"]]).toContainEqual(a.file(f2)?.tags)
  })
})

describe("name search and color filter", () => {
  function sample(): { lib: Library; work: string; y2026: string; ids: { resume: string; notes: string; top: string; gone: string } } {
    const lib = new Library(new Y.Doc())
    const work = okValue(lib.createGroup("Work", null))
    const y2026 = okValue(lib.createGroup("2026", work))
    const ids = {
      resume: file(lib, "Résumé final", y2026, "s1"),
      notes: file(lib, "Meeting notes", work, "s2"),
      top: file(lib, "RESUME old", null, "s3"),
      gone: file(lib, "resume trashed", null, "s4"),
    }
    lib.trashFile(ids.gone)
    return { lib, work, y2026, ids }
  }

  it("ignores case and accents and shows the group path", () => {
    const { lib, ids } = sample()
    expect(foldText("Résumé")).toBe("resume")
    const found = findItems(lib, "resume", null)
    // "Résumé final" sorts before "RESUME old": case and accents do not count.
    expect(found.map((item) => item.id)).toEqual([ids.resume, ids.top])
    expect(found.find((item) => item.id === ids.resume)?.path).toBe("Work / 2026")
    expect(found.find((item) => item.id === ids.top)?.path).toBe("Top level")
  })

  it("needs every word, in any order, and leaves the Trash out", () => {
    const { lib, ids } = sample()
    expect(findItems(lib, "final résumé", null).map((item) => item.id)).toEqual([ids.resume])
    expect(findItems(lib, "trashed", null)).toEqual([])
    expect(findItems(lib, "  ", null)).toEqual([])
    expect(isFinding("  ", null)).toBe(false)
    expect(isFinding("", "red")).toBe(true)
  })

  it("filters by color, groups too, and combines with the search", () => {
    const { lib, work, ids } = sample()
    lib.setTags("file", ids.resume, ["red"])
    lib.setTags("file", ids.notes, ["red", "blue"])
    lib.setTags("file", ids.gone, ["red"])
    lib.setTags("group", work, ["red"])
    const red = findItems(lib, "", "red")
    expect(red.map((item) => [item.kind, item.id])).toEqual([
      ["group", work],
      ["file", ids.notes],
      ["file", ids.resume],
    ])
    expect(findItems(lib, "resume", "red").map((item) => item.id)).toEqual([ids.resume])
    expect(findItems(lib, "notes", "blue").map((item) => item.id)).toEqual([ids.notes])
    expect(findItems(lib, "resume", "blue")).toEqual([])
  })
})

describe("move rules", () => {
  it("refuses a group into itself or its subgroup, and moves to the top level", () => {
    const lib = new Library(new Y.Doc())
    const a = okValue(lib.createGroup("A", null))
    const b = okValue(lib.createGroup("B", a))
    const c = okValue(lib.createGroup("C", b))
    const f = file(lib, "Notes", c)
    expect(lib.canMove("group", a, a)).toBe(false)
    expect(lib.canMove("group", a, c)).toBe(false)
    expect(lib.moveItem("group", a, c).ok).toBe(false)
    expect(lib.group(a)?.parentId).toBe(null)
    // The place now is no move.
    expect(lib.canMove("group", b, a)).toBe(false)
    expect(lib.canMove("file", f, c)).toBe(false)
    expect(lib.canMove("group", c, null)).toBe(true)
    okValue(lib.moveItem("group", c, null))
    expect(lib.group(c)?.parentId).toBe(null)
    okValue(lib.moveItem("file", f, null))
    expect(lib.file(f)?.groupId).toBe(null)
    expect(lib.canMove("file", f, null)).toBe(false)
    okValue(lib.moveItem("file", f, a))
    expect(lib.file(f)?.groupId).toBe(a)
    expect(lib.canMove("file", f, "missing")).toBe(false)
  })

  it("refuses a move onto a name that exists", () => {
    const lib = new Library(new Y.Doc())
    const a = okValue(lib.createGroup("A", null))
    file(lib, "Notes", a, "s1")
    const top = file(lib, "notes", null, "s2")
    expect(lib.moveItem("file", top, a).ok).toBe(false)
    expect(lib.file(top)?.groupId).toBe(null)
  })
})

describe("Settings search", () => {
  const sections = [
    { title: "Display", rows: ["UI scale 100% size zoom", "The size of the buttons"] },
    { title: "Sync", rows: ["State Synced", "Hub address localhost:17048"] },
    { title: "Storage", rows: ["Storage kept Yes persist", "Used 1 MB", "Free 2 GB"] },
  ]

  it("shows everything with no query", () => {
    expect(filterSettings(sections, " ").every((match) => match.shown && match.rows.every(Boolean))).toBe(true)
  })

  it("shows the matching rows and hides the other sections", () => {
    const result = filterSettings(sections, "hub")
    expect(result.map((match) => match.shown)).toEqual([false, true, false])
    expect(result[1]?.rows).toEqual([false, true])
  })

  it("shows a whole section when its title matches, and ignores case and accents", () => {
    const result = filterSettings(sections, "STÖRAGE")
    expect(result[2]).toEqual({ shown: true, rows: [true, true, true] })
    expect(filterSettings(sections, "ui scale")[0]?.rows).toEqual([true, false])
  })

  it("says No match when nothing fits", () => {
    expect(filterSettings(sections, "printer").some((match) => match.shown)).toBe(false)
    expect(noMatchText(" printer ")).toBe('No match for "printer".')
  })
})

describe("date of the last change", () => {
  const now = new Date(2026, 10, 6, 21, 30).getTime()

  it("says Today, Yesterday or a short date", () => {
    expect(changeText(new Date(2026, 10, 6, 14, 2).getTime(), now)).toBe("Today 14:02")
    expect(changeText(new Date(2026, 10, 5, 9, 15).getTime(), now)).toBe("Yesterday 09:15")
    expect(changeText(new Date(2026, 10, 5, 23, 59).getTime(), new Date(2026, 10, 6, 0, 5).getTime())).toBe("Yesterday 23:59")
    expect(changeText(new Date(2026, 10, 3, 8, 0).getTime(), now)).toBe("3 Nov 2026")
    expect(changeText(new Date(2025, 0, 31, 8, 0).getTime(), now)).toBe("31 Jan 2025")
    expect(changeText(new Date(2026, 2, 1, 10, 0).getTime(), new Date(2026, 2, 2, 8, 0).getTime())).toBe("Yesterday 10:00")
  })

  it("uses the time of the add when the PDF has no ink change", () => {
    expect(rowTime({ changedAt: null, addedAt: 7 })).toBe(7)
    expect(rowTime({ changedAt: 9, addedAt: 7 })).toBe(9)
  })
})
