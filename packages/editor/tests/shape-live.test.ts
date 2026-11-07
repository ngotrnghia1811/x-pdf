import { describe, expect, it } from "vitest"
import { HOLD_MS, HOLD_SLOP_PX, HoldDetector, type HoldClock } from "../src/ink/hold-detector"
import { LiveStroke, type LiveStrokeListener } from "../src/ink/live-stroke"
import { decodePoints } from "../src/ink/point-codec"
import { makeStroke, strokePiece, strokeShape } from "../src/ink/stroke-model"
import { outlineOptions, savedOutline, strokeOutline } from "../src/ink/stroke-outline"
import { RemoteLiveStrokes, liveMessage, readLiveMessage } from "../src/sync/live-message"

// A clock that the test moves by hand.
class FakeClock implements HoldClock {
  now = 0
  private next = 1
  private readonly timers = new Map<number, { at: number; callback: () => void }>()
  set(callback: () => void, ms: number): number {
    const id = this.next++
    this.timers.set(id, { at: this.now + ms, callback })
    return id
  }
  clear(id: number): void {
    this.timers.delete(id)
  }
  advance(ms: number): void {
    const end = this.now + ms
    for (;;) {
      const due = [...this.timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0]
      if (!due) break
      this.timers.delete(due[0])
      this.now = due[1].at
      due[1].callback()
    }
    this.now = end
  }
  get pending(): number {
    return this.timers.size
  }
}

describe("hold detector", () => {
  it("fires once after 500 ms with no move", () => {
    const clock = new FakeClock()
    let fired = 0
    const hold = new HoldDetector(() => (fired += 1), clock)
    hold.start(100, 100)
    clock.advance(HOLD_MS - 1)
    expect(fired).toBe(0)
    clock.advance(1)
    expect(fired).toBe(1)
    clock.advance(5000)
    expect(fired).toBe(1)
    expect(hold.running).toBe(false)
  })

  it("restarts the timer when the pen moves more than the slop", () => {
    const clock = new FakeClock()
    let fired = 0
    const hold = new HoldDetector(() => (fired += 1), clock)
    hold.start(0, 0)
    clock.advance(400)
    hold.move(HOLD_SLOP_PX + 1, 0)
    clock.advance(400)
    expect(fired).toBe(0)
    clock.advance(100)
    expect(fired).toBe(1)
  })

  it("keeps the timer for small moves around the same place", () => {
    const clock = new FakeClock()
    let fired = 0
    const hold = new HoldDetector(() => (fired += 1), clock)
    hold.start(50, 50)
    for (let i = 0; i < 10; i++) {
      clock.advance(40)
      hold.move(50 + (i % 2) * HOLD_SLOP_PX, 50)
    }
    clock.advance(100)
    expect(fired).toBe(1)
  })

  it("measures the slop from where the timer started, not from the last move", () => {
    const clock = new FakeClock()
    let fired = 0
    const hold = new HoldDetector(() => (fired += 1), clock)
    hold.start(0, 0)
    // A slow drift of 3 px at a time leaves the slop after the second move.
    clock.advance(200)
    hold.move(3, 0)
    clock.advance(200)
    hold.move(6, 0)
    clock.advance(499)
    expect(fired).toBe(0)
    clock.advance(1)
    expect(fired).toBe(1)
  })

  it("never fires after stop() or before start()", () => {
    const clock = new FakeClock()
    let fired = 0
    const hold = new HoldDetector(() => (fired += 1), clock)
    hold.move(10, 10)
    expect(clock.pending).toBe(0)
    hold.start(0, 0)
    hold.stop()
    clock.advance(2000)
    expect(fired).toBe(0)
    expect(clock.pending).toBe(0)
  })
})

describe("the live stroke with a shape", () => {
  const info = { id: "s1", page: "page-1", tool: "pen" as const, color: "#000000", width: 3 }

  it("replaces its points once and takes no more points", () => {
    const live = new LiveStroke()
    const events: string[] = []
    const listener: LiveStrokeListener = {
      start: () => events.push("start"),
      points: (added) => events.push(`points ${added.length}`),
      reset: (points, shape) => events.push(`reset ${points.length} ${shape}`),
      end: () => events.push("end"),
      cancel: () => events.push("cancel"),
    }
    live.listen(listener)
    live.start(info)
    live.add([1, 1, 5, 5, 9, 9])
    live.replace([0, 0, 10, 10], "line")
    live.add([20, 20])
    live.replace([0, 0, 99, 99], "box")
    expect(live.points).toEqual([0, 0, 10, 10])
    expect(live.shape).toBe("line")
    expect(events).toEqual(["start", "points 6", "reset 4 line"])
    const result = live.end()
    expect(result?.shape).toBe("line")
    expect(result?.points).toEqual([0, 0, 10, 10])
    expect(live.shape).toBeNull()
  })
})

describe("the live message of a shape", () => {
  const info = { id: "s1", page: "page-2", tool: "pen" as const, color: "#1f4fbf", width: 2 }

  it("holds the whole shape and names the kind", () => {
    const message = liveMessage(info, 0, [0, 0, 10, 10], "line")
    expect(message).toMatchObject({ n: 0, shape: "line", reset: true, pts: [0, 0, 10, 10] })
    expect(liveMessage(info, 0, [0, 0]).shape).toBeUndefined()
    expect(liveMessage(info, 0, [0, 0]).reset).toBeUndefined()
  })

  it("ignores an unknown shape word and a reset with no shape", () => {
    expect(readLiveMessage({ live: { ...liveMessage(info, 0, [0, 0, 1, 1]), shape: "star", reset: true } })?.shape).toBeUndefined()
    expect(readLiveMessage({ live: { ...liveMessage(info, 0, [0, 0, 1, 1]), shape: "box" } })?.shape).toBeUndefined()
    expect(readLiveMessage({ live: liveMessage(info, 0, [0, 0, 1, 1], "box") })).toMatchObject({ shape: "box", reset: true })
  })

  it("replaces the points of the remote stroke, also when the shape has fewer points", () => {
    const remote = new RemoteLiveStrokes()
    const freehand: number[] = []
    for (let i = 0; i < 100; i++) freehand.push(i, Math.sin(i / 5))
    expect(remote.apply(7, liveMessage(info, 0, freehand), 0)).toBe(true)
    const shape = [0, 0, 50, 0, 99, 0]
    expect(remote.apply(7, liveMessage(info, 0, shape, "line"), 10)).toBe(true)
    expect(remote.list()[0]?.points).toEqual(shape)
    expect(remote.list()[0]?.shape).toBe("line")
    // The same message again changes nothing, and a keep-alive of the shape too.
    expect(remote.apply(7, liveMessage(info, 0, shape, "line"), 20)).toBe(false)
  })

  it("starts a remote stroke straight from a shape message", () => {
    const remote = new RemoteLiveStrokes()
    expect(remote.apply(1, liveMessage(info, 0, [0, 0, 5, 5], "ellipse"), 0)).toBe(true)
    expect(remote.list()[0]).toMatchObject({ shape: "ellipse", points: [0, 0, 5, 5] })
  })
})

describe("the stroke with a shape", () => {
  const base = { tool: "pen" as const, color: "#000000", width: 3, points: [0, 0, 100, 0, 100, 100, 0, 100, 0, 0], device: "d", time: 1 }

  it("stores the field only for a shape", () => {
    expect(makeStroke(base)).not.toHaveProperty("shape")
    expect(makeStroke({ ...base, shape: "box" }).shape).toBe("box")
    expect(strokeShape(makeStroke({ ...base, shape: "box" }))).toBe("box")
    // Another version can write another word: the stroke is a normal stroke.
    expect(strokeShape({ ...makeStroke(base), shape: "star" as never })).toBeUndefined()
  })

  it("keeps the shape in the pieces after a part erase, with a new id", () => {
    const stroke = makeStroke({ ...base, shape: "box" })
    const piece = strokePiece(stroke, [0, 0, 50, 0])
    expect(piece.shape).toBe("box")
    expect(piece.id).not.toBe(stroke.id)
    expect(decodePoints(piece.pts)).toEqual([0, 0, 50, 0])
  })
})

describe("the outline options of a shape", () => {
  it("uses sharp options for a shape and the old options for a normal stroke", () => {
    const normal = outlineOptions(3, true)
    expect(normal.smoothing).toBe(0.5)
    expect(normal.streamline).toBe(0.5)
    for (const kind of ["line", "box", "ellipse"] as const) {
      const sharp = outlineOptions(3, true, kind)
      expect(sharp.smoothing).toBe(0)
      expect(sharp.streamline).toBe(0)
      expect(sharp.thinning).toBe(0)
      expect(sharp.size).toBe(3)
    }
  })

  it("keeps the corner of a box that smoothing would cut", () => {
    // A path of 100 units along the top, then 100 units down. The corner is (100, 0).
    const points: number[] = []
    for (let i = 0; i <= 50; i++) points.push(i * 2, 0)
    for (let i = 1; i <= 50; i++) points.push(100, i * 2)
    // How far the outline reaches past the corner, toward the outer diagonal (+x, -y).
    const reach = (outline: number[][]): number => Math.max(...outline.map((p) => (p[0] as number) - 100 + (0 - (p[1] as number))))
    // The width is 4, so the pen reaches 2 past the corner with a round join.
    expect(reach(strokeOutline(points, 4, true, "box"))).toBeGreaterThan(1.9)
    // The normal options cut the corner to half of that.
    expect(reach(strokeOutline(points, 4, true))).toBeLessThan(1.2)
  })

  it("makes the outline of a saved stroke with its own shape", () => {
    const points = [0, 0, 100, 0, 100, 100, 0, 100, 0, 0]
    const box = makeStroke({ tool: "pen", color: "#000", width: 3, points, device: "d", time: 1, shape: "box" })
    const free = makeStroke({ tool: "pen", color: "#000", width: 3, points, device: "d", time: 1 })
    expect(savedOutline(box)).toEqual(strokeOutline(points, 3, true, "box"))
    expect(savedOutline(free)).toEqual(strokeOutline(points, 3, true))
    expect(savedOutline(box)).not.toEqual(savedOutline(free))
  })
})
