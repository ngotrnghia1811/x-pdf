import type { PointerRec, TouchRec } from "../src/types"

// Builders for synthetic events. Each test sets only the fields that it checks.

export function pointer(overrides: Partial<PointerRec> & Pick<PointerRec, "ev" | "now">): PointerRec {
  return {
    id: 1,
    pt: "pen",
    prim: true,
    btn: 1,
    x: 100,
    y: 100,
    pr: 0.5,
    tpr: 0,
    tx: 0,
    ty: 0,
    alt: Math.PI / 2,
    az: 0,
    tw: 0,
    w: 1,
    h: 1,
    t: overrides.now,
    co: 1,
    pe: 0,
    dup: 0,
    lab: "stylus",
    ...overrides,
  }
}

export function touch(overrides: Partial<TouchRec> & Pick<TouchRec, "ev" | "now">): TouchRec {
  return {
    id: 1,
    tt: "direct",
    x: 100,
    y: 100,
    force: 0,
    rx: 10,
    ry: 10,
    rot: 0,
    alt: Math.PI / 2,
    az: 0,
    n: 1,
    t: overrides.now,
    lab: "finger",
    ...overrides,
  }
}
