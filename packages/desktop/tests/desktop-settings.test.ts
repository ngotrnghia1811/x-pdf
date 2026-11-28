import { mkdtempSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { defaultSettings, isHubAddress, loadSettings, parseSettings, saveSettings } from "../src/main/desktop-settings"
import { hostConfig } from "../src/main/hub-address"

const HOME = "/Users/someone"

describe("default settings", () => {
  it("runs the hub only on the MacBook", () => {
    expect(defaultSettings("my-mac", HOME).runHub).toBe(true)
    expect(defaultSettings("my-mini", HOME).runHub).toBe(false)
    expect(defaultSettings(null, HOME).runHub).toBe(false)
  })

  it("uses ~/Documents/x-pdf and the MacBook as the hub", () => {
    expect(defaultSettings(null, HOME)).toEqual({ runHub: false, hubAddress: "my-mac.local", folderPath: "/Users/someone/Documents/x-pdf", keepInkCopies: false, figureFolder: "" })
  })
})

describe("settings reader", () => {
  const defaults = defaultSettings("my-mini", HOME)

  it("gives the defaults for a missing file", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "x-pdf-settings-"))
    expect(loadSettings(path.join(dir, "settings.json"), defaults)).toEqual(defaults)
  })

  it("gives the defaults for a broken file", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "x-pdf-settings-"))
    const file = path.join(dir, "settings.json")
    writeFileSync(file, "{ not json")
    expect(loadSettings(file, defaults)).toEqual(defaults)
    expect(parseSettings("[1, 2]", defaults)).toEqual(defaults)
    expect(parseSettings("null", defaults)).toEqual(defaults)
  })

  it("keeps the valid fields and replaces the bad ones", () => {
    const text = JSON.stringify({ runHub: true, hubAddress: "bad address!", folderPath: "relative/path" })
    expect(parseSettings(text, defaults)).toEqual({ ...defaults, runHub: true })
  })

  it("reads the Keep ink copies switch and ignores a value that is not true or false", () => {
    expect(defaults.keepInkCopies).toBe(false)
    expect(parseSettings(JSON.stringify({ keepInkCopies: true, figureFolder: "/Volumes/Data/Figures" }), defaults).keepInkCopies).toBe(true)
    expect(parseSettings(JSON.stringify({ keepInkCopies: "yes" }), defaults).keepInkCopies).toBe(false)
  })

  it("reads back a saved file", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "x-pdf-settings-"))
    const file = path.join(dir, "deep", "settings.json")
    const value = { runHub: true, hubAddress: "192.0.2.237:17027", folderPath: "/Volumes/Data/PDF", keepInkCopies: true, figureFolder: "/Volumes/Data/Figures" }
    saveSettings(file, value)
    expect(loadSettings(file, defaults)).toEqual(value)
  })

  it("keeps the figure folder off until the user sets a full path", () => {
    expect(defaults.figureFolder).toBe("")
    expect(parseSettings(JSON.stringify({ figureFolder: "/Users/someone/Documents/x-editor/blog-figures" }), defaults).figureFolder).toBe("/Users/someone/Documents/x-editor/blog-figures")
    expect(parseSettings(JSON.stringify({ figureFolder: "blog-figures" }), defaults).figureFolder).toBe("")
    expect(parseSettings(JSON.stringify({ figureFolder: 7 }), defaults).figureFolder).toBe("")
    expect(parseSettings(JSON.stringify({ figureFolder: "" }), defaults).figureFolder).toBe("")
  })

  it("accepts a host and a host with a port only", () => {
    expect(isHubAddress("my-mac.local")).toBe(true)
    expect(isHubAddress("192.0.2.237:17027")).toBe(true)
    expect(isHubAddress("host:0")).toBe(false)
    expect(isHubAddress("host:70000")).toBe(false)
    expect(isHubAddress("http://host")).toBe(false)
    expect(isHubAddress("")).toBe(false)
  })
})

describe("hub address of the page", () => {
  it("uses this Mac when the hub runs here", () => {
    expect(hostConfig({ runHub: true, hubAddress: "x.local", folderPath: "/a", keepInkCopies: false, figureFolder: "" }, 17027)).toEqual({ hubHttp: "http://127.0.0.1:17027", hubWs: "ws://127.0.0.1:17027/sync" })
  })

  it("adds the plain port to a name with no port", () => {
    expect(hostConfig({ runHub: false, hubAddress: "my-mac.local", folderPath: "/a", keepInkCopies: false, figureFolder: "" }, 17027).hubHttp).toBe("http://my-mac.local:17027")
    expect(hostConfig({ runHub: false, hubAddress: "10.0.0.2:18000", folderPath: "/a", keepInkCopies: false, figureFolder: "" }, 17027).hubWs).toBe("ws://10.0.0.2:18000/sync")
  })
})
