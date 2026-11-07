import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { DEFAULT_WINDOW_COLOR, isWindowColor, loadWindowColor, parseWindowColor, saveWindowColor } from "../src/main/window-color"

describe("window color", () => {
  it("accepts only #rrggbb", () => {
    expect(isWindowColor("#121213")).toBe(true)
    expect(isWindowColor("#ABCDEF")).toBe(true)
    for (const bad of ["red", "#fff", "#12345g", "121213", "", null, 4, {}]) expect(isWindowColor(bad)).toBe(false)
  })

  it("gives the default for a missing or broken file", () => {
    expect(parseWindowColor(null)).toBe(DEFAULT_WINDOW_COLOR)
    expect(parseWindowColor("not json")).toBe(DEFAULT_WINDOW_COLOR)
    expect(parseWindowColor("null")).toBe(DEFAULT_WINDOW_COLOR)
    expect(parseWindowColor('{"color":"blue"}')).toBe(DEFAULT_WINDOW_COLOR)
    expect(parseWindowColor('{"color":"#123456"}')).toBe("#123456")
  })

  it("saves a color and loads it back", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "x-pdf-window-color-"))
    const file = path.join(dir, "sub", "window-color.json")
    expect(loadWindowColor(file)).toBe(DEFAULT_WINDOW_COLOR)
    saveWindowColor(file, "#002b36")
    expect(loadWindowColor(file)).toBe("#002b36")
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ color: "#002b36" })
    writeFileSync(file, "{")
    expect(loadWindowColor(file)).toBe(DEFAULT_WINDOW_COLOR)
  })
})
