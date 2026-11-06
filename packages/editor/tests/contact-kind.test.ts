import { describe, expect, it } from "vitest"
import { kindFromPointer, sameContact, TouchLog, type PointerContact } from "../src/input/contact-kind"

const pointer = (over: Partial<PointerContact>): PointerContact => ({ pointerType: "touch", width: 51.5, height: 51.5, x: 100, y: 200, time: 1000, ...over })

describe("stylus or finger", () => {
  it("takes pointerType pen as the stylus and mouse as the mouse", () => {
    expect(kindFromPointer(pointer({ pointerType: "pen", width: 0.5, height: 0.5 }))).toBe("stylus")
    expect(kindFromPointer(pointer({ pointerType: "pen", width: 40, height: 40 }))).toBe("stylus")
    expect(kindFromPointer(pointer({ pointerType: "mouse", width: 1, height: 1 }))).toBe("mouse")
  })

  it("takes a touch contact of 1 px or less as the stylus (R32: 0.5 px)", () => {
    expect(kindFromPointer(pointer({ width: 0.5, height: 0.5 }))).toBe("stylus")
    expect(kindFromPointer(pointer({ width: 1, height: 1 }))).toBe("stylus")
  })

  it("takes a touch contact of finger size as a finger", () => {
    expect(kindFromPointer(pointer({ width: 51.5, height: 51.5 }))).toBe("finger")
    expect(kindFromPointer(pointer({ width: 62.6, height: 62.6 }))).toBe("finger")
    // One small side is not enough.
    expect(kindFromPointer(pointer({ width: 0.5, height: 30 }))).toBe("finger")
  })

  it("matches a Touch and a pointer by time and position", () => {
    const p = pointer({})
    expect(sameContact(p, { stylus: true, x: 102, y: 201, time: 1005 })).toBe(true)
    expect(sameContact(p, { stylus: true, x: 100, y: 200, time: 1100 })).toBe(false)
    expect(sameContact(p, { stylus: true, x: 130, y: 200, time: 1000 })).toBe(false)
  })

  it("takes a finger-size touch as the stylus when a stylus Touch came first", () => {
    const log = new TouchLog()
    log.add({ stylus: true, x: 100.5, y: 199.5, time: 998 })
    expect(log.classify(pointer({}))).toBe("stylus")
  })

  it("keeps a finger a finger when the Touch is a finger, far away, or old", () => {
    const log = new TouchLog()
    log.add({ stylus: false, x: 100, y: 200, time: 1000 })
    expect(log.classify(pointer({}))).toBe("finger")
    log.add({ stylus: true, x: 400, y: 200, time: 1000 })
    expect(log.classify(pointer({}))).toBe("finger")
    const old = new TouchLog()
    old.add({ stylus: true, x: 100, y: 200, time: 500 })
    expect(old.classify(pointer({}))).toBe("finger")
  })

  it("forgets old Touches", () => {
    const log = new TouchLog()
    log.add({ stylus: true, x: 100, y: 200, time: 1000 })
    log.add({ stylus: false, x: 0, y: 0, time: 5000 })
    expect(log.stylusTouchFor(pointer({ time: 1000 }))).toBe(false)
  })
})
