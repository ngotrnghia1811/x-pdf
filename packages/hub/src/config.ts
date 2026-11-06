import path from "node:path"
import { REPO_ROOT } from "./paths"

// The ports and folders of the editor server.

// The output of `vite build` in packages/editor.
export const EDITOR_DIST_DIR = path.join(REPO_ROOT, "packages", "editor", "dist")

// WHY these defaults: the iPads already know these two addresses (Q-A 5.3 line 10).
export const DEFAULT_HTTPS_PORT = 17028
export const DEFAULT_HTTP_PORT = 17027

// WHY environment variables: the browser check runs the real server on other
// ports, so that it never clashes with a server that runs for the iPads.
function portFromEnv(name: string, fallback: number): number {
  const text = process.env[name]
  if (text === undefined || text === "") return fallback
  const port = Number(text)
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`${name} must be a port number from 1 to 65535, not "${text}".`)
  return port
}

export function serverPorts(): { https: number; http: number } {
  return { https: portFromEnv("X_PDF_HTTPS_PORT", DEFAULT_HTTPS_PORT), http: portFromEnv("X_PDF_HTTP_PORT", DEFAULT_HTTP_PORT) }
}
