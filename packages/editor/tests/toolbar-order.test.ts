import { expect, it } from "vitest"
import { defaultToolbarOrder, moveToolbarButton, parseToolbarOrder } from "../src/app/toolbar-order"

it("starts with three parts and the accepted button order", () => {
  const order = defaultToolbarOrder()
  expect(order.left).toEqual(["files", "side-panel", "page-number", "fit"])
  expect(order.middle).toEqual(["pen", "highlighter", "eraser", "lasso", "select-text", "text", "comment", "picture", "color", "size"])
  expect(order.right).toEqual(["undo", "redo", "search", "export", "bookmark", "lock", "sync", "settings", "fold", "hide"])
  expect(parseToolbarOrder(null)).toEqual(order)
})

it("moves within a part and to another part without duplicates", () => {
  const order = defaultToolbarOrder()
  const moved = moveToolbarButton(order, "search", "left", 1)
  expect(moved.left.slice(0, 3)).toEqual(["files", "search", "side-panel"])
  expect(moved.right).not.toContain("search")
  expect(order.right).toContain("search")
  expect(moveToolbarButton(moved, "search", "left", 3).left[3]).toBe("search")
  expect(defaultToolbarOrder()).toEqual(order)
})

it("puts a new Export button at its default place in an old saved order", () => {
  const old = defaultToolbarOrder()
  old.right = old.right.filter((id) => id !== "export")
  const saved = moveToolbarButton(old, "files", "right", 2)
  saved.right = saved.right.filter((id) => id !== "export")
  const loaded = parseToolbarOrder(saved)
  expect(loaded.right.indexOf("export")).toBe(loaded.right.indexOf("search") + 1)
  expect(loaded.right).toContain("files")
  expect(loaded.left).not.toContain("files")
})

it("drops unknown ids and duplicate ids and restores missing buttons", () => {
  const parsed = parseToolbarOrder({ left: ["files", "files", "unknown"], middle: ["settings"], right: [] })
  const all = Object.values(parsed).flat()
  expect(all.length).toBe(24)
  expect(new Set(all).size).toBe(24)
  expect(parsed.middle).toContain("settings")
})
