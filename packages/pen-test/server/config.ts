import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"

// One place for the paths, the ports and the names of the pen test server.

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..")
// The TLS files. The folder is in .gitignore. It holds a private key.
export const TLS_DIR = path.join(REPO_ROOT, ".tls")
// The logs that the iPads send, and the screenshots of the browser check.
export const LOG_DIR = path.join(REPO_ROOT, "pen-test-logs")
// The output of `vite build`.
export const DIST_DIR = path.join(REPO_ROOT, "packages", "pen-test", "dist")

// Ports 17017 and 17018 belong to x-editor. These two are next to them.
export const HTTPS_PORT = 17028
export const HTTP_PORT = 17027

export const HUB_HOST = "my-mac.local"
// 5 MB. The page keeps its log under 4 MB.
export const MAX_LOG_BYTES = 5 * 1024 * 1024

// The IPv4 address of the Wi-Fi interface of this Mac, or null.
export function lanIpv4(): string | null {
  const addresses = os.networkInterfaces()["en0"] ?? []
  return addresses.find((a) => a.family === "IPv4" && !a.internal)?.address ?? null
}

// The names that the certificate must cover.
export function certNames(): string[] {
  const ip = lanIpv4()
  return [HUB_HOST, "localhost", "127.0.0.1", ...(ip ? [ip] : [])]
}
