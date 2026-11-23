import os from "node:os"
import path from "node:path"

// The guard of the tests that write reports (Q-A 2:10.4 line 6).
//
// WHY: a test of the report routes must never write into the real hub folder of
// the user. The test takes its folder from X_PDF_DATA_DIR. It fails when the
// variable is missing or names the real folder. scripts/dev/cleanenv.sh sets
// the variable to a temp folder.

export function realHubFolder(home: string = os.homedir()): string {
  return path.join(home, "Library", "Application Support", "x-pdf", "hub")
}

export function assertTempDataDir(env: NodeJS.ProcessEnv = process.env, home: string = os.homedir()): string {
  const value = env["X_PDF_DATA_DIR"]
  if (value === undefined || value === "") {
    throw new Error("X_PDF_DATA_DIR is not set. Run the test through scripts/dev/cleanenv.sh.")
  }
  const folder = path.resolve(value)
  const real = realHubFolder(home)
  if (folder === real || folder.startsWith(`${real}${path.sep}`)) {
    throw new Error(`X_PDF_DATA_DIR names the real hub folder ${real}. Run the test through scripts/dev/cleanenv.sh.`)
  }
  return folder
}
