import { describe, expect, it } from "vitest"
import { PICTURE_MAX_SIDE, PICTURE_PAD, PICTURE_PPU, pictureArea, pictureFileName } from "../src/export/picture-area"
import { menuPosition } from "../src/viewer/lasso-overlay"

// Unit 2.2: the area of a Screenshot and the place of the lasso menu.

const A4 = { width: 595, height: 842 }

describe("screenshot area", () => {
  it("makes a 2 pixels per unit picture of an upright page", () => {
    const area = pictureArea({ minX: 100, minY: 200, maxX: 300, maxY: 260 }, { ...A4, rotation: 0 }, 0)
    expect(area).toMatchObject({ origin: { x: 100, y: 200 }, width: 200, height: 60, pixelsPerUnit: PICTURE_PPU, pixelWidth: 400, pixelHeight: 120 })
  })

  it("adds the margin around ink and clips it to the page", () => {
    const area = pictureArea({ minX: 1, minY: 200, maxX: 300, maxY: 260 }, { ...A4, rotation: 0 }, PICTURE_PAD)
    expect(area?.origin.x).toBe(0)
    expect(area?.origin.y).toBe(200 - PICTURE_PAD)
    expect(area?.width).toBe(300 + PICTURE_PAD)
  })

  it("turns the box with the page (90 degrees)", () => {
    // Rotation 90: the shown page is 842 wide and 595 high. The point (x, y)
    // is shown at (height - y, x), so the box (100..300 wide, 200..260 high)
    // is shown at x = 842 - 260 .. 842 - 200 and y = 100 .. 300.
    const area = pictureArea({ minX: 100, minY: 200, maxX: 300, maxY: 260 }, { ...A4, rotation: 90 }, 0)
    expect(area?.origin).toEqual({ x: 582, y: 100 })
    expect(area?.width).toBe(60)
    expect(area?.height).toBe(200)
    expect(area?.pixelWidth).toBe(120)
    expect(area?.pixelHeight).toBe(400)
  })

  it("turns the box with the page (180 and 270 degrees)", () => {
    const half = pictureArea({ minX: 100, minY: 200, maxX: 300, maxY: 260 }, { ...A4, rotation: 180 }, 0)
    expect(half?.origin).toEqual({ x: 595 - 300, y: 842 - 260 })
    expect(half?.width).toBe(200)
    const back = pictureArea({ minX: 100, minY: 200, maxX: 300, maxY: 260 }, { ...A4, rotation: 270 }, 0)
    // Rotation 270: (x, y) is shown at (y, width - x).
    expect(back?.origin).toEqual({ x: 200, y: 595 - 300 })
    expect(back?.width).toBe(60)
    expect(back?.height).toBe(200)
  })

  it("clips a box that sticks out of a rotated page", () => {
    const area = pictureArea({ minX: -50, minY: -50, maxX: 700, maxY: 900 }, { ...A4, rotation: 90 }, 0)
    expect(area?.origin).toEqual({ x: 0, y: 0 })
    expect(area?.width).toBe(842)
    expect(area?.height).toBe(595)
  })

  it("returns null for a box outside the page", () => {
    expect(pictureArea({ minX: 700, minY: 10, maxX: 800, maxY: 50 }, { ...A4, rotation: 0 }, 0)).toBeNull()
    expect(pictureArea({ minX: 10, minY: 10, maxX: 10.2, maxY: 10.3 }, { ...A4, rotation: 0 }, 0)).toBeNull()
  })

  it("keeps the longer side at 4096 pixels", () => {
    const huge = pictureArea({ minX: 0, minY: 0, maxX: 5000, maxY: 2500 }, { width: 5000, height: 2500, rotation: 0 }, 0)
    expect(huge?.pixelWidth).toBe(PICTURE_MAX_SIDE)
    expect(huge?.pixelHeight).toBe(PICTURE_MAX_SIDE / 2)
    expect(huge?.pixelsPerUnit).toBeLessThan(PICTURE_PPU)
  })
})

describe("screenshot file name", () => {
  it('is "<PDF name> page <N>.png"', () => {
    expect(pictureFileName("Notes.pdf", 3)).toBe("Notes page 3.png")
    expect(pictureFileName("Math notes", 12)).toBe("Math notes page 12.png")
  })

  it("drops characters that Save to Files rejects", () => {
    expect(pictureFileName('a/b:c*"d.pdf', 1)).toBe("a b c d page 1.png")
    expect(pictureFileName("", 1)).toBe("x-pdf page 1.png")
  })
})

describe("place of the lasso menu", () => {
  const menu = { width: 340, height: 48 }
  const stage = { width: 768, height: 900 }

  it("sits above the box, centered", () => {
    expect(menuPosition({ left: 300, top: 300, width: 100, height: 80 }, menu, stage)).toEqual({ left: 350 - 170, top: 300 - 48 - 8 })
  })

  it("goes below the box when there is no room above", () => {
    expect(menuPosition({ left: 300, top: 20, width: 100, height: 80 }, menu, stage)).toEqual({ left: 180, top: 108 })
  })

  it("goes inside the box when there is room neither above nor below", () => {
    const at = menuPosition({ left: 300, top: 20, width: 100, height: 870 }, menu, stage)
    expect(at.top).toBe(28)
  })

  it("stays inside the stage in x", () => {
    expect(menuPosition({ left: 0, top: 300, width: 40, height: 40 }, menu, stage).left).toBe(4)
    expect(menuPosition({ left: 740, top: 300, width: 28, height: 40 }, menu, stage).left).toBe(768 - 340 - 4)
  })

  it("stays clear of a panel that lies over the page", () => {
    // A side panel of 256 px at the left: the menu starts right of it.
    expect(menuPosition({ left: 160, top: 300, width: 450, height: 180 }, menu, stage, { left: 256, right: 0 }).left).toBe(260)
    // A tool panel of 256 px at the right: the menu ends left of it.
    expect(menuPosition({ left: 400, top: 300, width: 350, height: 180 }, menu, stage, { left: 0, right: 256 }).left).toBe(768 - 256 - 340 - 4)
    // A box that sits in the free part keeps the centered menu.
    expect(menuPosition({ left: 400, top: 300, width: 100, height: 80 }, menu, stage, { left: 256, right: 0 }).left).toBe(450 - 170)
  })
})
