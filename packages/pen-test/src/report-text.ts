// Turns one log into the plain text that `pnpm pen-test:report` prints.
// Pure code, so a test can check it.

import { GAP_MS, LOST_PEN_DOWN_MS, MIN_MOVES_PER_SECOND, summarize, type Summary } from "./analysis"
import type { Described } from "./stats"
import type { PenTestLog } from "./types"

function num(value: number | null | undefined, digits = 1): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "n/a"
  return String(Math.round(value * 10 ** digits) / 10 ** digits)
}

function yesNo(value: boolean | null | undefined): string {
  if (value === null || value === undefined) return "n/a"
  return value ? "yes" : "no"
}

function range(r: { min: number; max: number } | null | undefined): string {
  return r ? `${num(r.min, 3)} to ${num(r.max, 3)}` : "n/a"
}

function stat(d: Described | null, unit: string): string {
  if (d === null) return "no data"
  return `median ${num(d.median)} ${unit}, p95 ${num(d.p95)} ${unit}, max ${num(d.max)} ${unit} (n=${d.n})`
}

function size(d: Described | null): string {
  return d ? `${num(d.median)} (p95 ${num(d.p95)})` : "n/a"
}

const GUESS_TEXT: Record<Summary["stylus"]["guess"], string> = {
  pen: "ACTIVE STYLUS. Safari reports it as a pen (pointerType pen).",
  "pen-in-touch-events-only": "PEN, BUT ONLY IN TOUCH EVENTS. Pointer Events did not report a pen.",
  touch: "CAPACITIVE STYLUS or finger. Safari reports it as touch (pointerType touch).",
  none: "NO CONTACT SEEN.",
}

export function formatLog(log: PenTestLog, fileName: string): string {
  const s = summarize(log.analysis)
  const d = log.device
  const lines: string[] = []
  const add = (text = "") => lines.push(text)

  add(`=== ${log.deviceLabel} === ${fileName}`)
  add(`Session: ${num(log.durationMs / 1000)} s, ${log.strokes} strokes drawn, started ${log.startedAt}`)
  add(`Device: ${d.userAgent}`)
  add(`Screen: ${d.screen.w}x${d.screen.h} at ${d.dpr}x, window ${d.inner.w}x${d.inner.h}, maxTouchPoints ${d.maxTouchPoints}`)
  add(`Home Screen web app (standalone): ${yesNo(d.navigatorStandalone ?? d.displayModeStandalone)}`)
  add(`Frame rate: ${num(d.frameRate, 0)} fps (measured over 2 s)`)
  add(`API: getCoalescedEvents ${yesNo(d.hasCoalesced)}, getPredictedEvents ${yesNo(d.hasPredicted)}, TouchEvent ${yesNo(d.hasTouchEvent)}`)
  if (!log.pdf.ok) add(`PDF page: did NOT render (${log.pdf.error ?? "unknown error"})`)
  add()

  add(`Stylus type guess: ${GUESS_TEXT[s.stylus.guess]}`)
  for (const reason of s.stylus.reasons) add(`  - ${reason}`)
  add()

  add("Pointer Events by pointerType:")
  const pointerKinds = Object.entries(s.pointerTypes)
  if (pointerKinds.length === 0) add("  none")
  for (const [type, p] of pointerKinds) {
    add(`  ${type}: ${p.events} events, ${p.downs} downs, ${p.moves} moves, ${p.cancels} cancels`)
    if (p.pressure) add(`    pressure ${num(p.pressure.min, 3)} to ${num(p.pressure.max, 3)}, varies: ${yesNo(p.pressure.varies)} (${p.pressure.distinct} different values)`)
    add(`    tilt x ${range(p.tilt.x)}, y ${range(p.tilt.y)}, seen: ${yesNo(p.tilt.seen)}`)
  }
  add("Touch Events by touchType:")
  const touchKinds = Object.entries(s.touchTypes)
  if (touchKinds.length === 0) add("  none")
  for (const [type, t] of touchKinds) {
    add(`  ${type}: ${t.events} events, ${t.starts} starts, ${t.moves} moves, ${t.cancels} cancels`)
    add(`    force ${range(t.force)}, seen: ${yesNo(t.forceSeen)}, altitudeAngle ${range(t.altitude)}`)
  }
  add(`Cancelled contacts: ${s.cancels.pointer} Pointer Events, ${s.cancels.touch} Touch Events`)
  add()

  add(`Events per second (move events with the contact down, only seconds with ${MIN_MOVES_PER_SECOND} or more):`)
  const rateKinds = Object.entries(s.rates)
  if (rateKinds.length === 0) add("  not enough strokes")
  for (const [type, r] of rateKinds) {
    add(`  ${type}: median ${num(r.movesMedian, 0)}, p95 ${num(r.movesP95, 0)} (${r.seconds} seconds)`)
    add(`    coalesced samples per second: median ${num(r.coalescedMedian, 0)}, p95 ${num(r.coalescedP95, 0)}`)
  }
  if (s.coalesced.apiSeen) {
    add(`Duplicate coalesced samples: ${s.coalesced.duplicates} of ${s.coalesced.samples} (${num(s.coalesced.duplicatePercent)}%)`)
  } else {
    add("Duplicate coalesced samples: n/a (getCoalescedEvents gave no samples)")
  }
  add()

  add("Timing. These are NOT the full pen-to-pixel delay (the delay until the screen shows the ink).")
  add("  Input-to-frame time = from event.timeStamp to the next requestAnimationFrame callback.")
  for (const path of ["pointer", "touch"] as const) {
    add(`  ${path} path, input-to-frame: ${stat(s.timing[path].inputToFrame, "ms")}`)
    add(`  ${path} path, event-to-handler: ${stat(s.timing[path].handlerLag, "ms")}`)
  }
  add()

  add(`Lost pen-downs (touchstart "stylus" with no pen pointerdown within ${LOST_PEN_DOWN_MS} ms): ${s.lostPenDowns}`)
  add(`Pen pointerdowns with no stylus touchstart: ${s.penDownsPointerOnly}`)
  add(`Gaps over ${GAP_MS} ms (contact down, no move event): ${s.gaps.total}, longest ${num(s.gaps.maxMs, 0)} ms`)
  add(`  Gaps where the other path kept sending moves: ${s.gaps.otherPathActive}. These point to a real event stop, not to a still pen.`)
  for (const [key, g] of Object.entries(s.gaps.byKey)) add(`  ${key}: ${g.count} gaps, longest ${num(g.maxMs, 0)} ms, other path active in ${g.otherPathActive}`)
  add()

  add("Taps that reached the page (all fingers down and up within 300 ms, little movement):")
  const tapKinds = Object.entries(s.taps.byKey)
  if (tapKinds.length === 0) add("  none")
  for (const [key, c] of tapKinds) {
    const [kind, fingers] = key.split(":")
    add(`  ${kind}, ${fingers} finger(s): ${c.taps} taps, ${c.doubles} double, ${c.triples} triple or more`)
  }
  const cancelled = Object.entries(s.taps.cancelledGroups)
  if (cancelled.length > 0) {
    add(`  Touch groups that the system cancelled: ${cancelled.map(([fingers, n]) => `${n} with ${fingers} finger(s)`).join(", ")}`)
  }
  add()

  add("Contact size by what the user held (median, p95). Pointer Events: width x height in px. Touch Events: radiusX x radiusY in px.")
  const sizes = Object.entries(s.contactSize)
  if (sizes.length === 0) add("  no contact")
  for (const [label, c] of sizes) {
    add(`  ${label}: pointer ${size(c?.pointerW ?? null)} x ${size(c?.pointerH ?? null)}, touch radius ${size(c?.touchRx ?? null)} x ${size(c?.touchRy ?? null)}`)
  }
  return lines.join("\n")
}
