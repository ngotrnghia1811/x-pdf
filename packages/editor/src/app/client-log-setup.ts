import { host } from "../host/host-api"
import { canvasBudget } from "../viewer/canvas-budget"
import { ClientLog, type LogLine } from "./client-log"

// The one client log of the page, and the listeners for faults that nobody
// catches. See client-log.ts for the rules.

let base = ""
let device = "unknown"

const MEGA = 1_000_000

function deviceKind(): string {
  if (host()) return "mac-app"
  return navigator.maxTouchPoints > 1 ? "touch" : "desktop"
}

// WHY these facts: they separate the three guesses for the empty pages (a
// stuck worker, too many canvas pixels, lost canvas pixels).
function context(): string {
  const parts = [
    `canvas=${(canvasBudget.total() / MEGA).toFixed(1)}M/${canvasBudget.count()}`,
    `limit=${canvasBudget.limit / MEGA}M`,
    `dpr=${window.devicePixelRatio || 1}`,
    `screen=${screen.width}x${screen.height}`,
    `window=${window.innerWidth}x${window.innerHeight}`,
    `kind=${deviceKind()}`,
    `visible=${document.visibilityState}`,
  ]
  const memory = (performance as Performance & { memory?: { usedJSHeapSize?: number } }).memory
  if (memory?.usedJSHeapSize) parts.push(`heap=${Math.round(memory.usedJSHeapSize / MEGA)}M`)
  const deviceMemory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory
  if (deviceMemory) parts.push(`ram=${deviceMemory}G`)
  return parts.join(" ")
}

async function send(label: string, lines: LogLine[]): Promise<boolean> {
  // WHY: a request with no network makes the browser print an error. The lines
  // stay in the queue and go out when the network is back.
  if (navigator.onLine === false) return false
  const response = await fetch(`${base}/log`, {
    method: "POST",
    // WHY text/plain: it needs no preflight on the plain port of the Mac app.
    headers: { "content-type": "text/plain" },
    body: JSON.stringify({ device: label, lines }),
  })
  return response.ok
}

export const clientLog = new ClientLog({
  now: () => Date.now(),
  setTimer(run, ms) {
    const id = window.setTimeout(run, ms)
    return () => window.clearTimeout(id)
  },
  send,
  device: () => device,
  context,
})

// `hubBase` is the address of the hub for the Mac app, or "" for the same origin.
export function startClientLog(hubBase: string, deviceId: string): void {
  base = hubBase
  device = `${deviceKind()}-${deviceId.slice(0, 6)}`
  const text = (value: unknown): string => (value instanceof Error ? `${value.name}: ${value.message}` : String(value))
  window.addEventListener("error", (event) => clientLog.add("error", `${event.message} ${event.filename}:${event.lineno}`))
  window.addEventListener("unhandledrejection", (event) => clientLog.add("rejection", text(event.reason)))
  clientLog.add("start", `ua=${navigator.userAgent.slice(0, 120)}`)
}
