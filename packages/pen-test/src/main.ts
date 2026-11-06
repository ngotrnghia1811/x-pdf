import "./style.css"
import { PRESSURE_VARIES_MIN, settle, summarize } from "./analysis"
import { collectDeviceFacts, measureFrameRate } from "./device"
import { Ink } from "./ink"
import { attachInput } from "./input"
import { Recorder } from "./recorder"
import { postLog, serializeLog } from "./sender"
import { loadSettings, saveSettings } from "./settings"
import type { PenTestLog, Settings } from "./types"

// The pen test page. It shows one PDF page, lets the user draw on it, records
// everything that the stylus and the fingers send, and posts the numbers to
// the server on the Mac (see server/server.ts).

const AUTO_SEND_MS = 15_000
const READOUT_MS = 500
const TICK_MS = 50
const SAMPLE_PDF = "/sample.pdf"

function byId<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id)
  if (!element) throw new Error(`Missing element #${id}`)
  return element as T
}

const stage = byId("stage")
const sheet = byId("sheet")
const pdfCanvas = byId<HTMLCanvasElement>("pdf")
const readout = byId("readout")
const sendStatus = byId("send-status")

const settings: Settings = loadSettings()
const recorder = new Recorder()
recorder.label = settings.label
const ink = new Ink(byId<HTMLCanvasElement>("ink-done"), byId<HTMLCanvasElement>("ink-live"))
const device = collectDeviceFacts()
const sessionId = typeof crypto.randomUUID === "function" ? crypto.randomUUID() : `s${Date.now()}${Math.floor(Math.random() * 1e9)}`
const startedAt = new Date().toISOString()
const startedPerf = performance.now()
const pdfStatus: PenTestLog["pdf"] = { ok: false, error: "still loading" }

// ---- Frames -----------------------------------------------------------------

// The pressure "varies" when the stylus sent several different values. Then
// "Pressure: Auto" uses the real pressure. Else it simulates the pressure from
// the speed of the stroke.
function pressureVaries(): boolean {
  const state = recorder.state
  if (settings.path === "pointer") return Object.values(state.pointer).some((p) => p.pressureDistinct.length >= PRESSURE_VARIES_MIN)
  return Object.values(state.touch).some((t) => t.force !== null && t.force.max - t.force.min > 0.05)
}

let frameQueued = false
function requestFrame(): void {
  if (frameQueued) return
  frameQueued = true
  requestAnimationFrame(() => {
    frameQueued = false
    recorder.onFrame()
    ink.simulatePressure = settings.pressure === "simulate" || (settings.pressure === "auto" && !pressureVaries())
    ink.render()
  })
}

// ---- Layout -----------------------------------------------------------------

let aspect = 842 / 595 // A4, until pdf.js tells the real value
let renderPdf: ((canvas: HTMLCanvasElement, cssWidth: number, dpr: number) => Promise<void>) | null = null
let pdfTimer: number | undefined

function layout(): void {
  const margin = 8
  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  // The whole page must fit in the area, because the area does not scroll.
  const width = Math.max(100, Math.floor(Math.min(stage.clientWidth - margin * 2, (stage.clientHeight - margin * 2) / aspect)))
  const height = Math.round(width * aspect)
  sheet.style.width = `${width}px`
  sheet.style.height = `${height}px`
  ink.resize(width, height, dpr)
  requestFrame()
  // pdf.js draws again after the size stops changing.
  window.clearTimeout(pdfTimer)
  pdfTimer = window.setTimeout(() => {
    if (!renderPdf) return
    renderPdf(pdfCanvas, width, dpr).catch((error: unknown) => failPdf(error))
  }, 120)
}

function failPdf(error: unknown): void {
  pdfStatus.ok = false
  pdfStatus.error = error instanceof Error ? error.message : String(error)
  document.body.dataset.pdf = "error"
  document.body.dataset.pdfError = pdfStatus.error
}

async function startPdf(): Promise<void> {
  try {
    // A dynamic import: if pdf.js cannot run here, the test still works.
    const { loadSheet } = await import("./pdf-page")
    const loaded = await loadSheet(SAMPLE_PDF)
    aspect = loaded.aspect
    renderPdf = loaded.render
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    layout()
    await loaded.render(pdfCanvas, sheet.clientWidth, dpr)
    pdfStatus.ok = true
    pdfStatus.error = null
    document.body.dataset.pdf = "ready"
  } catch (error) {
    failPdf(error)
  }
}

// ---- Top bar ----------------------------------------------------------------

type SegmentKey = "path" | "drawWith" | "pressure" | "label"

function bindSegment(key: SegmentKey): void {
  const root = byId(`seg-${key}`)
  const paint = () => {
    for (const button of root.querySelectorAll("button")) button.setAttribute("aria-pressed", String(button.dataset["value"] === settings[key]))
  }
  root.addEventListener("click", (event) => {
    const button = (event.target as HTMLElement).closest("button")
    if (!button) return
    ;(settings as unknown as Record<string, string>)[key] = button.dataset["value"] ?? ""
    if (key === "label") recorder.label = settings.label
    saveSettings(settings)
    paint()
  })
  paint()
}

for (const key of ["path", "drawWith", "pressure", "label"] as const) bindSegment(key)

const deviceInput = byId<HTMLInputElement>("device-label")
deviceInput.value = settings.deviceLabel
deviceInput.addEventListener("input", () => {
  settings.deviceLabel = deviceInput.value
  saveSettings(settings)
})

byId("clear").addEventListener("click", () => {
  ink.clear()
  requestFrame()
})

// ---- Log --------------------------------------------------------------------

function buildLog(keepRaw: number): PenTestLog {
  // Work on a copy: the page goes on recording, and `settle` closes the open
  // taps and the pending pen-downs in the copy only.
  const analysis = structuredClone(recorder.state)
  settle(analysis)
  return {
    version: 1,
    sessionId,
    deviceLabel: settings.deviceLabel.trim(),
    startedAt,
    sentAt: new Date().toISOString(),
    durationMs: Math.round(performance.now() - startedPerf),
    strokes: ink.strokeCount,
    settings: { ...settings },
    device,
    pdf: { ...pdfStatus },
    analysis,
    raw: { pointer: recorder.rawPointer.snapshot(keepRaw), touch: recorder.rawTouch.snapshot(keepRaw) },
  }
}

let sending = false
let sentCount = -1

async function send(): Promise<void> {
  if (sending) return
  sending = true
  const count = recorder.eventCount
  try {
    const saved = await postLog(serializeLog(buildLog))
    sentCount = count
    sendStatus.textContent = `Last send OK at ${new Date().toLocaleTimeString()}: ${saved.file} (${Math.round(saved.bytes / 1024)} KB)`
  } catch (error) {
    sendStatus.textContent = `Last send FAILED at ${new Date().toLocaleTimeString()}: ${error instanceof Error ? error.message : String(error)}`
  } finally {
    sending = false
  }
}

const sendIfNew = () => {
  if (recorder.eventCount !== sentCount) void send()
}

byId("send").addEventListener("click", () => void send())
window.setInterval(sendIfNew, AUTO_SEND_MS)
// The last send before the page goes away. It is best effort: the browser can
// stop the page before the request ends. The send every 15 seconds is the safety net.
window.addEventListener("pagehide", sendIfNew)
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") sendIfNew()
})

// ---- Live readout -------------------------------------------------------------

let lastMoves = 0
let lastReadout = performance.now()

function updateReadout(): void {
  const sum = summarize(recorder.state)
  const now = performance.now()
  const moves = Object.values(sum.pointerTypes).reduce((n, p) => n + p.moves, 0) + Object.values(sum.touchTypes).reduce((n, t) => n + t.moves, 0)
  const perSecond = Math.round(((moves - lastMoves) / (now - lastReadout)) * 1000)
  lastMoves = moves
  lastReadout = now

  const kind = sum.pointerTypes["pen"] ?? sum.pointerTypes["touch"] ?? sum.pointerTypes["mouse"]
  const pressure = kind?.pressure ? `${kind.pressure.min.toFixed(2)} to ${kind.pressure.max.toFixed(2)}` : "none"
  const tapsOf = (fingers: number) =>
    Object.entries(sum.taps.byKey)
      .filter(([key]) => key.endsWith(`:${fingers}`))
      .reduce((n, [, c]) => n + c.taps, 0)
  const drawing =
    settings.drawWith === "both" ? "pen and finger" : settings.drawWith === "pen" ? "pen only" : recorder.penSeen ? "pen only (auto)" : "pen and finger (auto)"

  readout.textContent = [
    `stylus type: ${sum.stylus.guess}`,
    `pressure: ${pressure}`,
    `tilt: ${kind?.tilt.seen ? "yes" : "no"}`,
    `events/s: ${perSecond}`,
    `lost pen-downs: ${sum.lostPenDowns}`,
    `gaps: ${sum.gaps.total}`,
    `2-finger taps: ${tapsOf(2)}`,
    `3-finger taps: ${tapsOf(3)}`,
    `fps: ${device.frameRate ?? "measuring"}`,
    `draws with: ${drawing}`,
    `strokes: ${ink.strokeCount}`,
  ].join(" | ")
}

// ---- Start --------------------------------------------------------------------

attachInput({ stage, sheet, recorder, ink, getSettings: () => settings, requestFrame })
new ResizeObserver(layout).observe(stage)
layout()
window.setInterval(() => recorder.tick(), TICK_MS)
window.setInterval(updateReadout, READOUT_MS)
updateReadout()
sendStatus.textContent = "Nothing sent yet. The page sends every 15 seconds while there is new data."
void startPdf()
void measureFrameRate().then((fps) => {
  device.frameRate = fps
})
