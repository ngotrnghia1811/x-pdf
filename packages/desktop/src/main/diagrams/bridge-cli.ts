import { DiagramBridge } from "./bridge"
import { scanRoots } from "./scan"
import os from "node:os"

// Runs the diagram bridge with no Electron: node --import tsx bridge-cli.ts
// scripts/check-editor-diagrams.mjs starts it, once for each fake Mac.
//
// - X_PDF_MAC_NAME: the name of the Mac. Required.
// - X_PDF_DIAGRAM_ROOTS: the folders to scan, split by ":". Required.
// - X_PDF_HUB_HTTP and X_PDF_HUB_WS: the hub addresses. Required.
// - X_PDF_BRIDGE_POLL_MS: the time between two ticks. Default 3000.
//
// WHY required: a run must never fall back to the real workspaces of the user.

function need(name: string): string {
  const value = process.env[name]
  if (!value) {
    console.error(`${name} is not set.`)
    process.exit(2)
  }
  return value
}

const bridge = new DiagramBridge({
  mac: need("X_PDF_MAC_NAME"),
  roots: scanRoots({ X_PDF_DIAGRAM_ROOTS: need("X_PDF_DIAGRAM_ROOTS") }, os.homedir(), true),
  hubHttp: need("X_PDF_HUB_HTTP"),
  hubWs: need("X_PDF_HUB_WS"),
  pollMs: Number(process.env["X_PDF_BRIDGE_POLL_MS"] ?? "3000"),
  log: (line) => console.log(line),
})
bridge.start()
console.log("diagram bridge is running")

for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.on(signal, () => void bridge.stop().finally(() => process.exit(0)))
}
