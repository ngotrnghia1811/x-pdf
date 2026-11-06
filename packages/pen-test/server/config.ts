import path from "node:path"
import { REPO_ROOT } from "../../hub/src/paths"

// One place for the paths and the ports of the pen test server. The
// certificate code and the host names are in packages/hub/src.

export { HUB_HOST, REPO_ROOT, certNames, lanIpv4 } from "../../hub/src/paths"

// The logs that the iPads send, and the screenshots of the browser check.
export const LOG_DIR = path.join(REPO_ROOT, "pen-test-logs")
// The output of `vite build`.
export const DIST_DIR = path.join(REPO_ROOT, "packages", "pen-test", "dist")

// WHY these ports: the editor keeps 17028 and 17027, the addresses that the
// iPads already know (Q-A 5.3 line 10). 17017 and 17018 belong to x-editor.
export const HTTPS_PORT = 17026
export const HTTP_PORT = 17025

// 5 MB. The page keeps its log under 4 MB.
export const MAX_LOG_BYTES = 5 * 1024 * 1024
