import os from "node:os"
import path from "node:path"

// The hub data folder: the Yjs rooms and the PDF bytes.
//
// WHY X_PDF_DATA_DIR: the checks run the real hub with a temp folder, so that
// they never touch the data of the user.

export function hubDataDir(env: NodeJS.ProcessEnv = process.env): string {
  const fromEnv = env["X_PDF_DATA_DIR"]
  if (fromEnv !== undefined && fromEnv !== "") return path.resolve(fromEnv)
  return path.join(os.homedir(), "Library", "Application Support", "x-pdf", "hub")
}
