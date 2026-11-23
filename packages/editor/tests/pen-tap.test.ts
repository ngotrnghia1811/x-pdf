import { describe, expect, it } from "vitest"
import { buttonName, CLICK_DROP_MS, PEN_TAP_MAX_MOVE_PX, PEN_TAP_MAX_MS, PenTapGuard, penTapLine } from "../src/input/pen-tap"

const A = "button-a"
const B = "button-b"

describe("the pen tap guard (Q-A 2:10.2)", () => {
  it("runs a button at pen up when pen down and up hit the same button", () => {
    const guard = new PenTapGuard<string>()
    guard.down(1, A, 100, 100, 1000)
    expect(guard.up(1, A, 102, 101, 1060)).toBe(true)
  })

  it("is no tap when the pen moves too far, holds too long or ends on another button", () => {
    const guard = new PenTapGuard<string>()
    guard.down(1, A, 100, 100, 1000)
    expect(guard.up(1, A, 100 + PEN_TAP_MAX_MOVE_PX + 1, 100, 1050)).toBe(false)
    guard.down(2, A, 100, 100, 2000)
    expect(guard.up(2, A, 100, 100, 2000 + PEN_TAP_MAX_MS + 1)).toBe(false)
    guard.down(3, A, 100, 100, 3000)
    expect(guard.up(3, B, 100, 100, 3050)).toBe(false)
    guard.down(4, null, 100, 100, 4000)
    expect(guard.up(4, A, 100, 100, 4050)).toBe(false)
  })

  it("is no tap after a cancel or with no pen down", () => {
    const guard = new PenTapGuard<string>()
    guard.down(1, A, 0, 0, 1000)
    guard.cancel(1)
    expect(guard.up(1, A, 0, 0, 1010)).toBe(false)
    expect(guard.up(9, A, 0, 0, 1010)).toBe(false)
  })

  it("keeps a pen hold of 500 ms (a pin removal) out of the taps", () => {
    const guard = new PenTapGuard<string>()
    guard.down(1, A, 5, 5, 1000)
    expect(guard.up(1, A, 5, 5, 1500)).toBe(false)
  })

  it("drops the click of a tap that ran, once", () => {
    const guard = new PenTapGuard<string>()
    guard.down(1, A, 100, 100, 1000)
    guard.up(1, A, 100, 100, 1050)
    expect(guard.click(A, 100, 100, 1060)).toBe("drop")
    // A second click is a new press.
    expect(guard.click(A, 100, 100, 1070)).toBe("run")
  })

  it("lets a click through when no tap ran, or when the window is over", () => {
    const guard = new PenTapGuard<string>()
    expect(guard.click(A, 100, 100, 1000)).toBe("run")
    guard.down(1, A, 100, 100, 2000)
    guard.up(1, A, 100, 100, 2050)
    expect(guard.click(A, 100, 100, 2050 + CLICK_DROP_MS + 1)).toBe("run")
  })

  it("drops a click near the tap point when the button is gone (a menu line)", () => {
    const guard = new PenTapGuard<string>()
    guard.down(1, A, 100, 100, 1000)
    guard.up(1, A, 100, 100, 1050)
    expect(guard.click(null, 110, 108, 1060)).toBe("drop")
  })

  it("lets a click on another button far from the tap through", () => {
    const guard = new PenTapGuard<string>()
    guard.down(1, A, 100, 100, 1000)
    guard.up(1, A, 100, 100, 1050)
    expect(guard.click(B, 400, 300, 1060)).toBe("run")
    // The tap still waits for its own click.
    expect(guard.click(A, 100, 100, 1070)).toBe("drop")
  })
})

describe("the log line of a pen tap (Q-A 2:10.2 line 3)", () => {
  it("names the button by action, tool or item, and never by its label", () => {
    expect(buttonName({ action: "undo", tool: "", item: "", className: "bar-button" })).toBe("undo")
    expect(buttonName({ action: "", tool: "pen", item: "", className: "bar-button tool" })).toBe("tool-pen")
    expect(buttonName({ action: "", tool: "", item: "rename", className: "menu-item" })).toBe("item-rename")
    expect(buttonName({ action: "", tool: "", item: "", className: "bar-button color-cell" })).toBe("color-cell")
    expect(buttonName({ action: "", tool: "", item: "", className: "" })).toBe("button")
  })

  it("says whether a click came", () => {
    expect(penTapLine("floating-bar", "undo", false)).toBe("floating-bar undo click=no")
    expect(penTapLine("top-bar", "color", true)).toBe("top-bar color click=yes")
  })
})
