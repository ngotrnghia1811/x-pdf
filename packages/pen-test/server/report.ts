// Prints a plain-text summary of every log in pen-test-logs.
// Run it with `pnpm pen-test:report`.

import { existsSync, readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { formatLog } from "../src/report-text"
import type { PenTestLog } from "../src/types"
import { LOG_DIR } from "./config"

function main(): void {
  if (!existsSync(LOG_DIR)) {
    console.log(`No logs yet. The folder ${LOG_DIR} does not exist.`)
    return
  }
  const names = readdirSync(LOG_DIR)
    .filter((name) => name.endsWith(".json") && !name.startsWith("."))
    .sort()
  if (names.length === 0) {
    console.log(`No logs in ${LOG_DIR}.`)
    return
  }
  const blocks: string[] = []
  for (const name of names) {
    try {
      const log = JSON.parse(readFileSync(path.join(LOG_DIR, name), "utf-8")) as PenTestLog
      if (log.version !== 1) throw new Error(`unknown log version ${String(log.version)}`)
      blocks.push(formatLog(log, name))
    } catch (error) {
      blocks.push(`=== ${name} ===\nCould not read this log: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  console.log(blocks.join("\n\n"))
}

main()
