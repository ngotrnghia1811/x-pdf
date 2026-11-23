import { describe, expect, it } from "vitest"
import {
  BUTTON_LABEL,
  MAX_CAPTURE_PIXELS,
  PICTURE_LIMIT,
  PICTURE_SCALES,
  TOAST_SAVED,
  TOAST_SENT,
  areaOf,
  buttonRect,
  captureRatio,
  clampPoint,
  dataUrlBytes,
  firstFit,
  isTooSmall,
  overlaps,
  reportId,
  screenOf,
  timeText,
} from "../src/issues/issue-model"
import { Selection } from "../src/issues/selection"
import { PenSketch } from "../src/issues/pen-sketch"

describe("the words and sizes of the tool", () => {
  it("keeps the words of the oc2 skill", () => {
    expect(BUTTON_LABEL).toBe("Report a visual issue")
    expect(TOAST_SENT).toBe("Issue sent. Thank you.")
    expect(TOAST_SAVED).toBe("Issue saved. It goes to the hub when you are home.")
    expect(PICTURE_LIMIT).toBe(4 * 1024 * 1024)
    expect(PICTURE_SCALES).toEqual([1, 3 / 4, 1 / 2, 1 / 3])
  })

  it("puts the button 16 px from the bottom and right edges, 40 x 40 px", () => {
    expect(buttonRect(1024, 736)).toEqual({ x: 968, y: 680, width: 40, height: 40 })
    expect(buttonRect(1590, 1160)).toEqual({ x: 1534, y: 1104, width: 40, height: 40 })
  })
})

describe("areas", () => {
  it("makes an area from two corners in any order", () => {
    expect(areaOf({ x: 50, y: 60 }, { x: 10, y: 20 })).toEqual({ x: 10, y: 20, width: 40, height: 40 })
  })
  it("takes no picture under 16 x 16 px", () => {
    expect(isTooSmall({ x: 0, y: 0, width: 15, height: 100 })).toBe(true)
    expect(isTooSmall({ x: 0, y: 0, width: 100, height: 15.9 })).toBe(true)
    expect(isTooSmall({ x: 0, y: 0, width: 16, height: 16 })).toBe(false)
  })
  it("keeps a point inside the window", () => {
    expect(clampPoint({ x: -5, y: 900 }, 1024, 736)).toEqual({ x: 0, y: 736 })
  })
  it("tells when two areas overlap", () => {
    const button = buttonRect(1024, 736)
    expect(overlaps(button, { x: 960, y: 700, width: 30, height: 10 })).toBe(true)
    expect(overlaps(button, { x: 900, y: 700, width: 68, height: 10 })).toBe(false)
  })
})

describe("the id of a report", () => {
  it("has the UTC time and 6 hex characters", () => {
    const id = reportId(new Date("2026-11-23T10:05:09Z"), () => 0.999)
    expect(id).toBe("20261123T100509Z-ffffff")
    expect(reportId(new Date("2026-11-23T10:05:09Z"), () => 0)).toBe("20261123T100509Z-000000")
    expect(reportId(new Date())).toMatch(/^\d{8}T\d{6}Z-[0-9a-f]{6}$/)
  })
})

describe("the size of the picture", () => {
  const dataUrlOf = (bytes: number): string => `data:image/png;base64,${Buffer.alloc(bytes, 1).toString("base64")}`
  it("counts the bytes of a data address", () => {
    for (const size of [0, 1, 2, 3, 100, 1001]) expect(dataUrlBytes(dataUrlOf(size))).toBe(size)
  })
  it("shrinks to 3/4, 1/2 and 1/3 until the picture fits", () => {
    const asked: number[] = []
    const sizes: Record<number, number> = { 1: 5000, 0.75: 4000, 0.5: 2000, [1 / 3]: 500 }
    const fit = firstFit((scale) => {
      asked.push(scale)
      return dataUrlOf(sizes[scale] as number)
    }, 2500)
    expect(asked).toEqual([1, 0.75, 0.5])
    expect(fit?.scale).toBe(0.5)
  })
  it("gives null when even 1/3 is too large", () => {
    expect(firstFit(() => dataUrlOf(100), 50)).toBeNull()
  })
  it("keeps the capture inside the pixel cap", () => {
    expect(captureRatio(1024, 736, 2)).toBe(2)
    expect(captureRatio(1590, 1160, 3)).toBe(2)
    expect(captureRatio(1024, 736, 1)).toBe(1)
    const big = captureRatio(3000, 2000, 2)
    expect(3000 * 2000 * big * big).toBeLessThanOrEqual(MAX_CAPTURE_PIXELS + 1)
    expect(big).toBeGreaterThan(1)
    // WHY 1: a window that is over the cap at 1 pixel for each CSS pixel keeps this floor.
    expect(captureRatio(6000, 4000, 2)).toBe(1)
  })
})

describe("the screen and the time", () => {
  it("names the screen from the page address", () => {
    expect(screenOf("")).toBe("File list")
    expect(screenOf("#/")).toBe("File list")
    expect(screenOf("#/file/0123abcd")).toBe("PDF view")
    expect(screenOf("#/diagram/oc2%2Fboard")).toBe("Diagram view")
  })
  it("keeps a time text that it cannot read", () => {
    expect(timeText("not a time")).toBe("not a time")
    expect(timeText("2026-11-23T10:05:00Z")).toMatch(/2026/)
  })
})

describe("the selection drag", () => {
  const make = (): Selection => new Selection(() => 1024, () => 736)

  it("gives the area at release when it is 16 x 16 px or more", () => {
    const selection = make()
    selection.press({ x: 100, y: 100 })
    selection.move({ x: 200, y: 180 })
    expect(selection.area).toEqual({ x: 100, y: 100, width: 100, height: 80 })
    expect(selection.dragging).toBe(true)
    expect(selection.release({ x: 220, y: 200 })).toEqual({ x: 100, y: 100, width: 120, height: 100 })
    expect(selection.dragging).toBe(false)
  })

  it("takes no picture for a tap or a short drag", () => {
    const selection = make()
    selection.press({ x: 100, y: 100 })
    expect(selection.release({ x: 100, y: 100 })).toBeNull()
    selection.press({ x: 100, y: 100 })
    expect(selection.release({ x: 110, y: 400 })).toBeNull()
    expect(selection.release({ x: 500, y: 500 })).toBeNull()
  })

  it("keeps the area inside the window", () => {
    const selection = make()
    selection.press({ x: -20, y: -20 })
    expect(selection.release({ x: 2000, y: 2000 })).toEqual({ x: 0, y: 0, width: 1024, height: 736 })
  })

  it("drops a running drag at Esc, then stops the selection at the next Esc", () => {
    const selection = make()
    expect(selection.escape()).toBe("stopped")
    selection.press({ x: 10, y: 10 })
    selection.move({ x: 90, y: 90 })
    expect(selection.escape()).toBe("dropped")
    expect(selection.area).toBeNull()
    expect(selection.dragging).toBe(false)
    expect(selection.escape()).toBe("stopped")
  })

  it("drops the drag when the system cancels the pointer", () => {
    const selection = make()
    selection.press({ x: 10, y: 10 })
    selection.cancel()
    expect(selection.release({ x: 300, y: 300 })).toBeNull()
  })
})

describe("the red pen", () => {
  it("keeps strokes, undoes the last one and clears all", () => {
    const sketch = new PenSketch()
    sketch.begin(1, 2, 3)
    sketch.extend(5, 6)
    sketch.extend(5, 6)
    sketch.end()
    sketch.begin(9, 9, 3)
    sketch.end()
    expect(sketch.count).toBe(2)
    expect(sketch.strokes[0]).toEqual({ width: 3, points: [1, 2, 5, 6] })
    sketch.undo()
    expect(sketch.count).toBe(1)
    sketch.clear()
    expect(sketch.count).toBe(0)
  })

  it("ignores a move with no stroke open", () => {
    const sketch = new PenSketch()
    sketch.extend(1, 1)
    sketch.begin(0, 0, 2)
    sketch.end()
    sketch.extend(4, 4)
    expect(sketch.strokes[0]?.points).toEqual([0, 0])
  })

  it("has the same width for the whole stroke", () => {
    const sketch = new PenSketch()
    sketch.begin(0, 0, 4.5)
    for (let i = 1; i < 20; i += 1) sketch.extend(i, i * 2)
    expect(sketch.strokes[0]?.width).toBe(4.5)
  })
})
