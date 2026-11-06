import { RAW_KEEP } from "./raw-keeper"
import type { PenTestLog } from "./types"

// The server refuses a body over 5 MB. The page stays well under it.
const LIMIT_CHARS = 4_000_000
// A request with keepalive can carry about 64 KB. A bigger one must not set it.
const KEEPALIVE_CHARS = 60_000

// Builds the JSON text of the log. If it is too big, the page keeps fewer raw
// events. The totals in the analysis do not change.
export function serializeLog(build: (keepRaw: number) => PenTestLog): string {
  let keep = RAW_KEEP
  for (;;) {
    const json = JSON.stringify(build(keep))
    if (json.length <= LIMIT_CHARS || keep <= 50) return json
    keep = Math.floor(keep / 2)
  }
}

export interface Saved {
  file: string
  bytes: number
}

export async function postLog(json: string): Promise<Saved> {
  const response = await fetch("/api/log", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: json,
    keepalive: json.length < KEEPALIVE_CHARS,
  })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return (await response.json()) as Saved
}
