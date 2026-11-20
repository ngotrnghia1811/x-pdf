import { sha256Of } from "./diagram-model"

// The scene and picture bytes on the hub file store (packages/hub/src/file-store.ts).
// The same route as the PDF bytes: /files/<sha256>. The hub checks that the
// SHA-256 of a PUT body is the name.
//
// `base` is "" in a browser (the page origin is the hub) and the address of the
// hub in the Mac app and in the bridge, for example http://127.0.0.1:17027.

const TIMEOUT_MS = 30_000

async function call(url: string, init: RequestInit): Promise<Response> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
  try {
    return await fetch(url, { ...init, cache: "no-store", signal: controller.signal })
  } finally {
    clearTimeout(timer)
  }
}

export async function hubHas(base: string, sha: string): Promise<boolean> {
  const response = await call(`${base}/files/${sha}`, { method: "HEAD" })
  return response.ok
}

// Uploads the bytes unless the hub has them.
export async function hubPut(base: string, sha: string, bytes: Uint8Array): Promise<void> {
  if (await hubHas(base, sha)) return
  const response = await call(`${base}/files/${sha}`, { method: "PUT", body: bytes as Uint8Array<ArrayBuffer>, headers: { "content-type": "application/octet-stream" } })
  if (!response.ok) throw new Error(`The hub refused the upload (HTTP ${response.status}).`)
}

// The bytes, or null when the hub does not have them.
// WHY the check: a wrong body must never become a scene on a device.
export async function hubGet(base: string, sha: string): Promise<Uint8Array | null> {
  const response = await call(`${base}/files/${sha}`, { method: "GET" })
  if (response.status === 404) return null
  if (!response.ok) throw new Error(`The hub did not send the file (HTTP ${response.status}).`)
  const bytes = new Uint8Array(await response.arrayBuffer())
  if ((await sha256Of(bytes)) !== sha) throw new Error("The bytes from the hub do not match their name.")
  return bytes
}
