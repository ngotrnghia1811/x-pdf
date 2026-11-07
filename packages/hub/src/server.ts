// The editor server and the sync hub. Start it with `pnpm editor`.
//
// - HTTPS on port 17028: the editor page for the iPads, the sync socket and
//   the PDF bytes.
// - HTTP on port 17027: the setup page, and the sync socket and the PDF bytes
//   for the Mac apps.
//
// WHY the servers in hub-server.ts: the Mac app starts the same hub. This
// file only adds the checks of the certificate and the build, and the output.

import { existsSync } from "node:fs"
import path from "node:path"
import { EDITOR_DIST_DIR, serverPorts } from "./config"
import { hubDataDir } from "./data-dir"
import { startHubServer } from "./hub-server"
import { certNames } from "./paths"
import { certProblems, readTls } from "./tls"

async function main(): Promise<void> {
  const ports = serverPorts()
  const tls = readTls()
  if (!tls) throw new Error("No certificate in .tls. Run: pnpm cert")
  const problems = certProblems(tls, certNames())
  if (problems.length > 0) console.warn(`Warning: the certificate does not fit this Mac (${problems.join("; ")}). Run: pnpm cert`)
  if (!existsSync(path.join(EDITOR_DIST_DIR, "index.html"))) throw new Error("No build in packages/editor/dist. Run: pnpm --filter @x-pdf/editor build")

  const dataDir = hubDataDir()
  const server = await startHubServer({ httpsPort: ports.https, httpPort: ports.http, dataDir, staticDir: EDITOR_DIST_DIR, tls })

  console.log("x-pdf editor server is running.")
  console.log("Editor (HTTPS):")
  for (const url of server.httpsUrls) console.log(`  ${url}`)
  console.log("Setup page with the certificate, and the hub for the Mac apps (HTTP):")
  for (const url of server.setupUrls) console.log(`  ${url}`)
  console.log(`Hub data folder: ${dataDir}`)
  console.log("Stop the server with Ctrl+C.")

  const stop = (): void => {
    void server.close().finally(() => process.exit(0))
  }
  process.on("SIGINT", stop)
  process.on("SIGTERM", stop)
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
})
