import { describe, expect, it } from "vitest"
import { TOOLBAR_BUTTONS, hiddenToSaved, parseHiddenButtons, shownParts, withButton, type BarState, type ToolbarButtonId } from "../src/app/toolbar-buttons"

// Unit 1.6: the choice of toolbar buttons and the parts that show now.

const state = (patch: Partial<BarState> = {}): BarState => ({ hidden: new Set(), locked: false, folded: false, tool: "pen", ...patch })

describe("toolbar button choice", () => {
  it("shows every button by default", () => {
    expect(parseHiddenButtons(undefined).size).toBe(0)
    expect(parseHiddenButtons(null).size).toBe(0)
    expect(parseHiddenButtons("redo").size).toBe(0)
    const parts = shownParts(state())
    for (const button of TOOLBAR_BUTTONS) expect(parts.has(button.id)).toBe(true)
  })

  it("lists the 24 buttons of the bar with a name and an icon each", () => {
    expect(TOOLBAR_BUTTONS).toHaveLength(24)
    expect(new Set(TOOLBAR_BUTTONS.map((b) => b.id)).size).toBe(24)
    // The lasso sits after the eraser (unit 2.2). The three tools of unit 3.1
    // follow the lasso.
    const ids = TOOLBAR_BUTTONS.map((b) => b.id)
    expect(ids.indexOf("picture")).toBe(ids.indexOf("comment") + 1)
    expect(ids.indexOf("lasso")).toBe(ids.indexOf("eraser") + 1)
    expect(ids.slice(ids.indexOf("lasso") + 1, ids.indexOf("lasso") + 4)).toEqual(["select-text", "text", "comment"])
    for (const button of TOOLBAR_BUTTONS) expect(button.name.length).toBeGreaterThan(0)
  })

  it("never hides Files or the cog", () => {
    expect(TOOLBAR_BUTTONS.filter((b) => b.always).map((b) => b.id)).toEqual(["files", "settings"])
    expect(parseHiddenButtons(["files", "settings", "redo"])).toEqual(new Set(["redo"]))
    const hidden = withButton(new Set(), "files", false)
    expect(hidden.size).toBe(0)
    expect(withButton(new Set(), "settings", false).size).toBe(0)
    const parts = shownParts(state({ hidden: new Set<ToolbarButtonId>(["files", "settings"]) }))
    expect(parts.has("files") && parts.has("settings")).toBe(true)
  })

  it("drops an unknown id and keeps the order of the bar when it saves", () => {
    const hidden = parseHiddenButtons(["bookmark", "nothing", 7, "redo", "redo"])
    expect(hidden).toEqual(new Set(["bookmark", "redo"]))
    expect(hiddenToSaved(hidden)).toEqual(["redo", "bookmark"])
  })

  it("hides and shows one button, and a reset shows all", () => {
    let hidden = withButton(new Set(), "redo", false)
    hidden = withButton(hidden, "bookmark", false)
    expect([...hidden].sort()).toEqual(["bookmark", "redo"])
    const parts = shownParts(state({ hidden }))
    expect(parts.has("redo") || parts.has("bookmark")).toBe(false)
    expect(parts.has("undo")).toBe(true)
    hidden = withButton(hidden, "redo", true)
    expect([...hidden]).toEqual(["bookmark"])
    // Reset is an empty set.
    expect(shownParts(state({ hidden: new Set() })).has("bookmark")).toBe(true)
  })
})

describe("parts of the bar that show now", () => {
  it("hides the drawing controls in Lock mode and keeps the rest", () => {
    const parts = shownParts(state({ locked: true }))
    for (const id of ["pen", "highlighter", "eraser", "lasso", "select-text", "text", "comment", "undo", "redo", "color", "size", "pins"] as const) expect(parts.has(id)).toBe(false)
    for (const id of ["side-panel", "files", "fit", "page-number", "bookmark", "search", "lock", "sync", "settings", "fold", "hide"] as const) expect(parts.has(id)).toBe(true)
  })

  it("gives the eraser no color and no pins", () => {
    const parts = shownParts(state({ tool: "eraser" }))
    expect(parts.has("color")).toBe(false)
    expect(parts.has("pins")).toBe(false)
    expect(parts.has("eraser-mode")).toBe(true)
    expect(shownParts(state({ tool: "pen" })).has("eraser-mode")).toBe(false)
  })

  it("gives the lasso no color, no pins and no size", () => {
    const parts = shownParts(state({ tool: "lasso" }))
    for (const id of ["color", "pins", "size", "eraser-mode"] as const) expect(parts.has(id)).toBe(false)
    expect(parts.has("lasso")).toBe(true)
    expect(parts.has("undo")).toBe(true)
  })

  it("gives the text tool a color and a size", () => {
    const parts = shownParts(state({ tool: "text" }))
    for (const id of ["color", "pins", "size"] as const) expect(parts.has(id)).toBe(true)
  })

  it("gives the select text tool a color but no size", () => {
    const parts = shownParts(state({ tool: "select-text" }))
    expect(parts.has("color") && parts.has("pins")).toBe(true)
    expect(parts.has("size")).toBe(false)
  })

  it("gives the comment tool no color, no pins and no size", () => {
    const parts = shownParts(state({ tool: "comment" }))
    for (const id of ["color", "pins", "size"] as const) expect(parts.has(id)).toBe(false)
    expect(parts.has("comment")).toBe(true)
  })

  it("follows the color button for the pins", () => {
    expect(shownParts(state()).has("pins")).toBe(true)
    expect(shownParts(state({ hidden: new Set<ToolbarButtonId>(["color"]) })).has("pins")).toBe(false)
  })

  it("keeps the current tool, its color, Undo and the unfold button when folded", () => {
    expect([...shownParts(state({ folded: true }))].sort()).toEqual(["color", "fold", "pen", "undo"])
    expect([...shownParts(state({ folded: true, tool: "highlighter" }))].sort()).toEqual(["color", "fold", "highlighter", "undo"])
  })

  it("shows the unfold button even if the user hid the fold button", () => {
    const parts = shownParts(state({ folded: true, hidden: new Set<ToolbarButtonId>(["fold"]) }))
    expect(parts.has("fold")).toBe(true)
  })

  it("folds the lasso to the lasso and Undo", () => {
    expect([...shownParts(state({ folded: true, tool: "lasso" }))].sort()).toEqual(["fold", "lasso", "undo"])
  })

  it("folds a text tool to the tool, its color and Undo", () => {
    expect([...shownParts(state({ folded: true, tool: "text" }))].sort()).toEqual(["color", "fold", "text", "undo"])
    expect([...shownParts(state({ folded: true, tool: "comment" }))].sort()).toEqual(["comment", "fold", "undo"])
  })

  it("folds the eraser to the eraser and Undo", () => {
    expect([...shownParts(state({ folded: true, tool: "eraser" }))].sort()).toEqual(["eraser", "fold", "undo"])
  })

  it("respects a hidden Undo in the folded bar", () => {
    const parts = shownParts(state({ folded: true, hidden: new Set<ToolbarButtonId>(["undo"]) }))
    expect(parts.has("undo")).toBe(false)
  })
})

// Unit 4.9: the diagram view shows the tools and hides the PDF-only parts (Q-A 2:4.3 line 2).
describe("diagram context", () => {
  const diagram = (patch: Partial<BarState> = {}): Set<string> => new Set(shownParts(state({ context: "diagram", ...patch })))

  it("keeps the 4 tools, Undo, Redo, the color, the pins, the size, the sync status and the cog", () => {
    const parts = diagram()
    for (const id of ["pen", "highlighter", "eraser", "lasso", "undo", "redo", "color", "pins", "size", "sync", "settings", "fold"]) expect(parts.has(id)).toBe(true)
  })

  it("hides the parts that work only on a PDF page", () => {
    const parts = diagram()
    for (const id of ["side-panel", "files", "select-text", "text", "comment", "picture", "fit", "page-number", "bookmark", "search", "export", "lock", "hide"]) expect(parts.has(id)).toBe(false)
  })

  it("follows the tool for the color and the size, as on a PDF", () => {
    expect(diagram({ tool: "eraser" }).has("color")).toBe(false)
    expect(diagram({ tool: "eraser" }).has("eraser-mode")).toBe(true)
    expect(diagram({ tool: "lasso" }).has("size")).toBe(false)
  })

  it("still respects a button that Settings hides", () => {
    expect(diagram({ hidden: new Set<ToolbarButtonId>(["lasso"]) }).has("lasso")).toBe(false)
  })

  it("does not change the PDF context", () => {
    const parts = shownParts(state())
    for (const id of ["side-panel", "files", "text", "picture", "fit", "export", "lock", "hide"]) expect(parts.has(id as ToolbarButtonId)).toBe(true)
  })
})
