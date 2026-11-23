import { describe, expect, it } from "vitest"
import { blockTag, rowTint } from "../src/library/tags"

// Unit 4.11, Q-A 2:10.2 lines 4 and 5: an open tagged folder tints one block.

describe("the tint of a row in the tree", () => {
  it("shows the own first tag of a row, also inside a block", () => {
    expect(rowTint(["blue", "green"], null)).toEqual({ tag: "blue", inherited: false })
    expect(rowTint(["blue"], "red")).toEqual({ tag: "blue", inherited: false })
  })

  it("shows the tint of the block on a row with no tag", () => {
    expect(rowTint([], "red")).toEqual({ tag: "red", inherited: true })
  })

  it("shows no tint on a row with no tag outside a block", () => {
    expect(rowTint([], null)).toBeNull()
  })
})

describe("the tag that the rows inside an open folder inherit", () => {
  it("is the first tag of the folder", () => {
    expect(blockTag(["green", "blue"], "red")).toBe("green")
  })

  it("is the tag that the folder inherits when it has no tag of its own", () => {
    expect(blockTag([], "red")).toBe("red")
  })

  it("is nothing for a folder with no tag outside a block", () => {
    expect(blockTag([], null)).toBeNull()
  })
})
