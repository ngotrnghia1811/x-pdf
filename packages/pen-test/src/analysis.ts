// The analysis of the pen test. Pure code: no DOM, no clock, no files.
//
// The page feeds every event into a state object (`addPointer`, `addTouch`).
// The state is plain JSON, so it goes into the log file as it is. The report
// reads the state and calls `summarize`. A test feeds small event lists and
// checks `summarize`.
//
// WHY running totals and not the raw events: the page keeps only the first
// and the last events (see `RawKeeper`). The totals cover every event.
//
// All times are the `now` field of a record: performance.now() in the handler.
// WHY not event.timeStamp: both paths (Pointer Events and Touch Events) are
// handled by the same thread, so the handler time puts them on one clock.

import { addSample, describe, newSamples, quantile, type Described, type Samples } from "./stats"
import { LABELS, type Label, type PointerRec, type TouchRec } from "./types"

// WebKit bug 269535: a stylus touchstart with no pen pointerdown within this
// time is a lost pen-down.
export const LOST_PEN_DOWN_MS = 50
// WebKit bug 301405: a contact that stays down but sends no move event for
// longer than this is a gap.
export const GAP_MS = 100
// A tap: every finger is down and up within this time and moves less than
// TAP_MAX_MOVE_PX.
export const TAP_MAX_MS = 300
export const TAP_MAX_MOVE_PX = 10
// Taps of the same kind with a pause of at most this time are one double or
// triple tap.
export const MULTI_TAP_GAP_MS = 350
// A touch group that never ended (a lost touchend) is dropped after this time.
const TAP_STALE_MS = 2000
// A second counts for the event rate only when it has at least this many move
// events. WHY: the first and the last second of a stroke are only partly full.
export const MIN_MOVES_PER_SECOND = 10
// The pressure "varies" when the pen sent at least this many different values.
export const PRESSURE_VARIES_MIN = 3

const PRESSURE_DISTINCT_CAP = 40
const GAP_LIST_CAP = 300
const TAP_LIST_CAP = 500

export type Path = "pointer" | "touch"

export interface Range {
  min: number
  max: number
}

export interface PointerTypeStats {
  events: number
  downs: number
  moves: number
  ups: number
  cancels: number
  pressure: Range | null
  pressureDistinct: number[] // rounded to 3 decimals, at most PRESSURE_DISTINCT_CAP
  tiltX: Range | null
  tiltY: Range | null
  tiltNonZero: number // events with tiltX or tiltY not 0
}

export interface TouchTypeStats {
  events: number
  starts: number
  moves: number
  ends: number
  cancels: number
  force: Range | null
  forceNonZero: number
  altitude: Range | null
}

export interface SizeSamples {
  pointerW: Samples
  pointerH: Samples
  touchRx: Samples
  touchRy: Samples
}

export interface Gap {
  path: Path
  kind: string // pointerType or touchType
  at: number // time of the last event before the gap
  ms: number // length of the gap
  otherPathActive: boolean // the other path kept sending events during the gap
}

interface GapTotals {
  count: number
  otherPathActive: number
  maxMs: number
}

interface Contact {
  path: Path
  kind: string
  last: number
  gap: Gap | null // the open gap, or null
}

interface TapGroup {
  start: number
  kind: string
  fingers: number // the most fingers down at the same time
  active: Record<string, [number, number]> // start position of each finger that is down
  moved: boolean
  cancelled: boolean
}

interface TapSequence {
  key: string
  count: number
  lastEnd: number
}

export interface TapCounts {
  taps: number
  doubles: number // sequences of exactly 2 taps
  triples: number // sequences of 3 or more taps
}

export interface TapRec {
  at: number
  fingers: number
  kind: string
}

export interface AnalysisState {
  pointer: Record<string, PointerTypeStats>
  touch: Record<string, TouchTypeStats>
  cancels: { pointer: number; touch: number }
  // pointerType -> second -> [move events, coalesced samples]
  rate: Record<string, Record<string, [number, number]>>
  coalesced: { moves: number; samples: number; duplicates: number; movesWithApi: number }
  timing: Record<Path, { handlerLag: Samples; inputToFrame: Samples }>
  contactSize: Partial<Record<Label, SizeSamples>>
  lost: {
    touchOnly: number // stylus touchstart with no pen pointerdown
    pointerOnly: number // pen pointerdown with no stylus touchstart
    pendingTouch: number[]
    pendingPointer: number[]
  }
  lastMove: Record<Path, number>
  contacts: Record<string, Contact>
  gaps: { total: number; byKey: Record<string, GapTotals>; list: Gap[] }
  tap: {
    group: TapGroup | null
    seq: TapSequence | null
    counts: Record<string, TapCounts> // key "<kind>:<fingers>"
    cancelledGroups: Record<string, number> // key "<fingers>"
    list: TapRec[]
  }
}

export function createState(): AnalysisState {
  return {
    pointer: {},
    touch: {},
    cancels: { pointer: 0, touch: 0 },
    rate: {},
    coalesced: { moves: 0, samples: 0, duplicates: 0, movesWithApi: 0 },
    timing: {
      pointer: { handlerLag: newSamples(), inputToFrame: newSamples() },
      touch: { handlerLag: newSamples(), inputToFrame: newSamples() },
    },
    contactSize: {},
    lost: { touchOnly: 0, pointerOnly: 0, pendingTouch: [], pendingPointer: [] },
    lastMove: { pointer: -1, touch: -1 }, // -1: no move yet. performance.now() is never negative.
    contacts: {},
    gaps: { total: 0, byKey: {}, list: [] },
    tap: { group: null, seq: null, counts: {}, cancelledGroups: {}, list: [] },
  }
}

function widen(range: Range | null, x: number): Range {
  return range === null ? { min: x, max: x } : { min: Math.min(range.min, x), max: Math.max(range.max, x) }
}

// ---------------------------------------------------------------------------
// Time rules. `tick` runs the rules that depend on the time passing.

export function tick(s: AnalysisState, now: number): void {
  // A pending pen-down that is older than the window can no longer match.
  const oldest = now - LOST_PEN_DOWN_MS
  s.lost.touchOnly += s.lost.pendingTouch.filter((t) => t < oldest).length
  s.lost.pendingTouch = s.lost.pendingTouch.filter((t) => t >= oldest)
  s.lost.pointerOnly += s.lost.pendingPointer.filter((t) => t < oldest).length
  s.lost.pendingPointer = s.lost.pendingPointer.filter((t) => t >= oldest)

  for (const contact of Object.values(s.contacts)) {
    if (contact.gap === null && now - contact.last > GAP_MS) openGap(s, contact, now)
  }
  if (s.tap.seq !== null && now - s.tap.seq.lastEnd > MULTI_TAP_GAP_MS) closeSequence(s)
}

// Closes everything that is still waiting for a later event. The page calls it
// on a copy of the state before it sends the log. It never opens a gap.
export function settle(s: AnalysisState): void {
  s.lost.touchOnly += s.lost.pendingTouch.length
  s.lost.pointerOnly += s.lost.pendingPointer.length
  s.lost.pendingTouch = []
  s.lost.pendingPointer = []
  closeSequence(s)
}

function otherPath(path: Path): Path {
  return path === "pointer" ? "touch" : "pointer"
}

function openGap(s: AnalysisState, contact: Contact, now: number): void {
  const gap: Gap = {
    path: contact.path,
    kind: contact.kind,
    at: contact.last,
    ms: now - contact.last,
    otherPathActive: s.lastMove[otherPath(contact.path)] > contact.last,
  }
  contact.gap = gap
  s.gaps.total += 1
  const key = `${gap.path}:${gap.kind}`
  const totals = (s.gaps.byKey[key] ??= { count: 0, otherPathActive: 0, maxMs: 0 })
  totals.count += 1
  if (gap.otherPathActive) totals.otherPathActive += 1
  totals.maxMs = Math.max(totals.maxMs, gap.ms)
  if (s.gaps.list.length < GAP_LIST_CAP) s.gaps.list.push(gap)
}

// A contact sent an event. A gap that is open now ends, and its length
// becomes exact. `tick` runs before this function and opens the gap.
function contactEvent(s: AnalysisState, key: string, now: number): void {
  const contact = s.contacts[key]
  if (contact === undefined) return
  if (contact.gap !== null) {
    contact.gap.ms = Math.round((now - contact.last) * 10) / 10
    const totals = s.gaps.byKey[`${contact.path}:${contact.kind}`]
    if (totals) totals.maxMs = Math.max(totals.maxMs, contact.gap.ms)
    contact.gap = null
  }
  contact.last = now
}

// ---------------------------------------------------------------------------
// Lost pen-downs (WebKit bug 269535). A pen touch must give two events at
// the same time: a pointerdown with pointerType "pen" and a touchstart with
// touchType "stylus". Each event waits for its partner for LOST_PEN_DOWN_MS.

function stylusTouchStart(s: AnalysisState, now: number): void {
  const index = s.lost.pendingPointer.findIndex((t) => Math.abs(now - t) <= LOST_PEN_DOWN_MS)
  if (index >= 0) s.lost.pendingPointer.splice(index, 1)
  else s.lost.pendingTouch.push(now)
}

function penPointerDown(s: AnalysisState, now: number): void {
  const index = s.lost.pendingTouch.findIndex((t) => Math.abs(now - t) <= LOST_PEN_DOWN_MS)
  if (index >= 0) s.lost.pendingTouch.splice(index, 1)
  else s.lost.pendingPointer.push(now)
}

// ---------------------------------------------------------------------------
// Taps. A touch group starts with the first finger down and ends when the
// last finger is up.

function tapStart(s: AnalysisState, r: TouchRec): void {
  const tap = s.tap
  if (tap.group !== null && r.now - tap.group.start > TAP_STALE_MS) tap.group = null
  if (tap.group === null) tap.group = { start: r.now, kind: r.tt, fingers: 0, active: {}, moved: false, cancelled: false }
  tap.group.active[String(r.id)] = [r.x, r.y]
  tap.group.fingers = Math.max(tap.group.fingers, Object.keys(tap.group.active).length)
}

function tapMove(s: AnalysisState, r: TouchRec): void {
  const group = s.tap.group
  const from = group?.active[String(r.id)]
  if (group && from && Math.hypot(r.x - from[0], r.y - from[1]) > TAP_MAX_MOVE_PX) group.moved = true
}

function tapEnd(s: AnalysisState, r: TouchRec, cancelled: boolean): void {
  const group = s.tap.group
  if (group === null || !(String(r.id) in group.active)) return
  delete group.active[String(r.id)]
  if (cancelled) group.cancelled = true
  if (Object.keys(group.active).length > 0) return
  s.tap.group = null
  if (group.cancelled) {
    const key = String(group.fingers)
    s.tap.cancelledGroups[key] = (s.tap.cancelledGroups[key] ?? 0) + 1
    return
  }
  if (group.moved || r.now - group.start > TAP_MAX_MS) return
  recordTap(s, group.start, r.now, group.fingers, group.kind)
}

function recordTap(s: AnalysisState, start: number, end: number, fingers: number, kind: string): void {
  const key = `${kind}:${fingers}`
  const counts = (s.tap.counts[key] ??= { taps: 0, doubles: 0, triples: 0 })
  counts.taps += 1
  if (s.tap.list.length < TAP_LIST_CAP) s.tap.list.push({ at: end, fingers, kind })
  const seq = s.tap.seq
  if (seq !== null && seq.key === key && start - seq.lastEnd <= MULTI_TAP_GAP_MS) {
    seq.count += 1
    seq.lastEnd = end
    return
  }
  closeSequence(s)
  s.tap.seq = { key, count: 1, lastEnd: end }
}

function closeSequence(s: AnalysisState): void {
  const seq = s.tap.seq
  if (seq === null) return
  s.tap.seq = null
  const counts = s.tap.counts[seq.key]
  if (!counts) return
  if (seq.count === 2) counts.doubles += 1
  else if (seq.count >= 3) counts.triples += 1
}

// ---------------------------------------------------------------------------
// Events

function sizeSamples(s: AnalysisState, label: Label): SizeSamples {
  return (s.contactSize[label] ??= { pointerW: newSamples(), pointerH: newSamples(), touchRx: newSamples(), touchRy: newSamples() })
}

export function addPointer(s: AnalysisState, r: PointerRec): void {
  tick(s, r.now)
  const stats = (s.pointer[r.pt] ??= {
    events: 0, downs: 0, moves: 0, ups: 0, cancels: 0,
    pressure: null, pressureDistinct: [], tiltX: null, tiltY: null, tiltNonZero: 0,
  })
  stats.events += 1
  const key = `p:${r.id}`

  if (r.ev === "down") {
    stats.downs += 1
    if (r.pt === "pen") penPointerDown(s, r.now)
    s.contacts[key] = { path: "pointer", kind: r.pt, last: r.now, gap: null }
  } else if (r.ev === "up" || r.ev === "cancel") {
    if (r.ev === "up") stats.ups += 1
    else {
      stats.cancels += 1
      s.cancels.pointer += 1
    }
    contactEvent(s, key, r.now)
    delete s.contacts[key]
  }

  if (r.ev === "down" || r.ev === "move") {
    stats.pressure = widen(stats.pressure, r.pr)
    const rounded = Math.round(r.pr * 1000) / 1000
    if (stats.pressureDistinct.length < PRESSURE_DISTINCT_CAP && !stats.pressureDistinct.includes(rounded)) stats.pressureDistinct.push(rounded)
    stats.tiltX = widen(stats.tiltX, r.tx)
    stats.tiltY = widen(stats.tiltY, r.ty)
    if (r.tx !== 0 || r.ty !== 0) stats.tiltNonZero += 1
    const size = sizeSamples(s, r.lab)
    addSample(size.pointerW, r.w)
    addSample(size.pointerH, r.h)
  }

  if (r.ev === "move") {
    stats.moves += 1
    contactEvent(s, key, r.now)
    s.lastMove.pointer = r.now
    const second = String(Math.floor(r.now / 1000))
    const bucket = ((s.rate[r.pt] ??= {})[second] ??= [0, 0])
    bucket[0] += 1
    bucket[1] += r.co
    s.coalesced.moves += 1
    s.coalesced.samples += r.co
    s.coalesced.duplicates += r.dup
    if (r.co > 0) s.coalesced.movesWithApi += 1
    addSample(s.timing.pointer.handlerLag, r.now - r.t)
  }
}

export function addTouch(s: AnalysisState, r: TouchRec): void {
  tick(s, r.now)
  const stats = (s.touch[r.tt] ??= { events: 0, starts: 0, moves: 0, ends: 0, cancels: 0, force: null, forceNonZero: 0, altitude: null })
  stats.events += 1
  const key = `t:${r.id}`

  if (r.ev === "start") {
    stats.starts += 1
    if (r.tt === "stylus") stylusTouchStart(s, r.now)
    s.contacts[key] = { path: "touch", kind: r.tt, last: r.now, gap: null }
    tapStart(s, r)
  } else if (r.ev === "move") {
    stats.moves += 1
    contactEvent(s, key, r.now)
    s.lastMove.touch = r.now
    tapMove(s, r)
    addSample(s.timing.touch.handlerLag, r.now - r.t)
  } else {
    if (r.ev === "end") stats.ends += 1
    else {
      stats.cancels += 1
      s.cancels.touch += 1
    }
    contactEvent(s, key, r.now)
    delete s.contacts[key]
    tapEnd(s, r, r.ev === "cancel")
  }

  if (r.ev === "start" || r.ev === "move") {
    stats.force = widen(stats.force, r.force)
    if (r.force !== 0) stats.forceNonZero += 1
    stats.altitude = widen(stats.altitude, r.alt)
    const size = sizeSamples(s, r.lab)
    addSample(size.touchRx, r.rx)
    addSample(size.touchRy, r.ry)
  }
}

// The time from a move event to the next animation frame, in milliseconds.
export function addInputToFrame(s: AnalysisState, path: Path, ms: number): void {
  addSample(s.timing[path].inputToFrame, ms)
}

// ---------------------------------------------------------------------------
// Summary

export type StylusGuess = "pen" | "pen-in-touch-events-only" | "touch" | "none"

export interface PressureSummary {
  min: number
  max: number
  distinct: number
  varies: boolean
}

export interface Summary {
  stylus: { guess: StylusGuess; reasons: string[] }
  pointerTypes: Record<
    string,
    {
      events: number
      downs: number
      moves: number
      cancels: number
      pressure: PressureSummary | null
      tilt: { x: Range | null; y: Range | null; seen: boolean }
    }
  >
  touchTypes: Record<string, { events: number; starts: number; moves: number; cancels: number; force: Range | null; forceSeen: boolean; altitude: Range | null }>
  rates: Record<string, { seconds: number; movesMedian: number; movesP95: number; coalescedMedian: number; coalescedP95: number }>
  coalesced: { moves: number; samples: number; duplicates: number; duplicatePercent: number | null; apiSeen: boolean }
  timing: Record<Path, { handlerLag: Described | null; inputToFrame: Described | null }>
  lostPenDowns: number
  penDownsPointerOnly: number
  gaps: { total: number; maxMs: number; otherPathActive: number; byKey: Record<string, GapTotals> }
  taps: { byKey: Record<string, TapCounts>; cancelledGroups: Record<string, number> }
  contactSize: Partial<
    Record<Label, { pointerW: Described | null; pointerH: Described | null; touchRx: Described | null; touchRy: Described | null }>
  >
  cancels: { pointer: number; touch: number }
}

export function summarize(s: AnalysisState): Summary {
  const pointerTypes: Summary["pointerTypes"] = {}
  for (const [type, p] of Object.entries(s.pointer)) {
    pointerTypes[type] = {
      events: p.events,
      downs: p.downs,
      moves: p.moves,
      cancels: p.cancels,
      pressure: p.pressure && {
        min: p.pressure.min,
        max: p.pressure.max,
        distinct: p.pressureDistinct.length,
        varies: p.pressureDistinct.length >= PRESSURE_VARIES_MIN,
      },
      tilt: { x: p.tiltX, y: p.tiltY, seen: p.tiltNonZero > 0 },
    }
  }

  const touchTypes: Summary["touchTypes"] = {}
  for (const [type, t] of Object.entries(s.touch)) {
    touchTypes[type] = {
      events: t.events,
      starts: t.starts,
      moves: t.moves,
      cancels: t.cancels,
      force: t.force,
      forceSeen: t.forceNonZero > 0,
      altitude: t.altitude,
    }
  }

  const rates: Summary["rates"] = {}
  for (const [type, seconds] of Object.entries(s.rate)) {
    const full = Object.values(seconds).filter(([moves]) => moves >= MIN_MOVES_PER_SECOND)
    if (full.length === 0) continue
    const moves = full.map(([m]) => m)
    const coalesced = full.map(([, c]) => c)
    rates[type] = {
      seconds: full.length,
      movesMedian: quantile(moves, 0.5) as number,
      movesP95: quantile(moves, 0.95) as number,
      coalescedMedian: quantile(coalesced, 0.5) as number,
      coalescedP95: quantile(coalesced, 0.95) as number,
    }
  }

  const gapTotals = Object.values(s.gaps.byKey)
  const contactSize: Summary["contactSize"] = {}
  for (const label of LABELS) {
    const size = s.contactSize[label]
    if (!size) continue
    contactSize[label] = {
      pointerW: describe(size.pointerW),
      pointerH: describe(size.pointerH),
      touchRx: describe(size.touchRx),
      touchRy: describe(size.touchRy),
    }
  }

  const c = s.coalesced
  return {
    stylus: guessStylus(pointerTypes, touchTypes),
    pointerTypes,
    touchTypes,
    rates,
    coalesced: {
      moves: c.moves,
      samples: c.samples,
      duplicates: c.duplicates,
      duplicatePercent: c.samples > 0 ? Math.round((c.duplicates / c.samples) * 1000) / 10 : null,
      apiSeen: c.movesWithApi > 0,
    },
    timing: {
      pointer: { handlerLag: describe(s.timing.pointer.handlerLag), inputToFrame: describe(s.timing.pointer.inputToFrame) },
      touch: { handlerLag: describe(s.timing.touch.handlerLag), inputToFrame: describe(s.timing.touch.inputToFrame) },
    },
    lostPenDowns: s.lost.touchOnly,
    penDownsPointerOnly: s.lost.pointerOnly,
    gaps: {
      total: s.gaps.total,
      maxMs: gapTotals.reduce((max, g) => Math.max(max, g.maxMs), 0),
      otherPathActive: gapTotals.reduce((sum, g) => sum + g.otherPathActive, 0),
      byKey: s.gaps.byKey,
    },
    taps: { byKey: s.tap.counts, cancelledGroups: s.tap.cancelledGroups },
    contactSize,
    cancels: s.cancels,
  }
}

// The guess of the stylus type. Safari reports a capacitive stylus as a
// finger (pointerType "touch", touchType "direct"). It reports an active
// stylus as a pen (pointerType "pen", touchType "stylus").
function guessStylus(pointerTypes: Summary["pointerTypes"], touchTypes: Summary["touchTypes"]): Summary["stylus"] {
  const pen = pointerTypes["pen"]
  const stylusTouch = touchTypes["stylus"]
  const touch = pointerTypes["touch"]
  const direct = touchTypes["direct"]

  if (pen && pen.events > 0) {
    const reasons = [`${pen.events} Pointer Events had pointerType "pen".`]
    if (pen.pressure) reasons.push(pen.pressure.varies ? `The pressure changed (${pen.pressure.distinct} different values).` : `The pressure did not change (${pen.pressure.min} to ${pen.pressure.max}).`)
    reasons.push(pen.tilt.seen ? "The tilt changed." : "The tilt stayed at 0.")
    return { guess: "pen", reasons }
  }
  if (stylusTouch && stylusTouch.events > 0) {
    return {
      guess: "pen-in-touch-events-only",
      reasons: [
        `${stylusTouch.events} Touch Events had touchType "stylus", but no Pointer Event had pointerType "pen".`,
        "Safari saw a pen but gave the Pointer Events path a different type. This is the case of WebKit bug 269535.",
      ],
    }
  }
  if ((touch && touch.events > 0) || (direct && direct.events > 0)) {
    return {
      guess: "touch",
      reasons: [
        `${touch?.events ?? 0} Pointer Events had pointerType "touch". ${direct?.events ?? 0} Touch Events had touchType "direct".`,
        "No event had pointerType \"pen\" or touchType \"stylus\". Safari treats this stylus as a finger.",
        "A capacitive stylus gives no pressure and no tilt. Safari cannot tell it from a finger.",
      ],
    }
  }
  return { guess: "none", reasons: ["The page saw no touch, pen or mouse contact."] }
}
