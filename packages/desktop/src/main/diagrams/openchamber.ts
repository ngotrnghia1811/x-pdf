// The OpenChamber routes of the Diagrams tab, as a small client (unit 4.8).
// The routes are in vendor/openchamber/packages/web/server/lib/oc2/diagrams.js
// of the oc2 repo (read only). x-pdf never changes them and never writes a
// diagram file or the database itself (Q-A 2:1.5 line 11).
//
// WHY 127.0.0.1: each OpenChamber server listens on this Mac only.
// WHY a timeout: a stuck server must not stop the bridge.
// A failed call is an answer with status 0, never a thrown error.

export interface Answer {
  status: number
  // The JSON body, or null.
  body: Record<string, unknown> | null
  // A plain sentence for a failed call, else "".
  error: string
}

export interface ListItem {
  slug: string
  title: string
  version: number
  time: number
  drawn: boolean
}

export type Fetch = typeof fetch

const TIMEOUT_MS = 8000

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null
}

export class OpenChamber {
  constructor(
    readonly port: number,
    private readonly request: Fetch = fetch,
  ) {}

  private async call(method: string, route: string, init: { body?: BodyInit; headers?: Record<string, string> } = {}): Promise<Answer> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
    try {
      const response = await this.request(`http://127.0.0.1:${this.port}${route}`, { method, ...init, signal: controller.signal })
      let body: Record<string, unknown> | null = null
      try {
        body = record(await response.json())
      } catch {
        body = null
      }
      const message = typeof body?.["error"] === "string" ? body["error"] : ""
      return { status: response.status, body, error: response.ok ? "" : message || `OpenChamber answered HTTP ${response.status}.` }
    } catch (error) {
      return { status: 0, body: null, error: error instanceof Error && error.name === "AbortError" ? "OpenChamber did not answer in time." : "OpenChamber does not run." }
    } finally {
      clearTimeout(timer)
    }
  }

  private query(directory: string): string {
    return `directory=${encodeURIComponent(directory)}`
  }

  list(directory: string): Promise<Answer> {
    return this.call("GET", `/api/oc2/diagrams?${this.query(directory)}`)
  }

  read(directory: string, slug: string): Promise<Answer> {
    return this.call("GET", `/api/oc2/diagrams/${encodeURIComponent(slug)}?${this.query(directory)}`)
  }

  // A Save of the user. `expected` is the version that the edit started from.
  // WHY no sessionId: x-pdf cannot know the chat of the user (Q-A 2:1.5 line 7).
  save(directory: string, slug: string, scene: unknown, expected: number, reason: string): Promise<Answer> {
    const body = JSON.stringify({ scene, author: "you", reason, expected })
    return this.call("PUT", `/api/oc2/diagrams/${encodeURIComponent(slug)}?${this.query(directory)}`, { body, headers: { "content-type": "application/json" } })
  }

  picture(directory: string, slug: string, version: number, png: Uint8Array): Promise<Answer> {
    return this.call("PUT", `/api/oc2/diagrams/${encodeURIComponent(slug)}/picture?version=${version}&${this.query(directory)}`, { body: png as Uint8Array<ArrayBuffer>, headers: { "content-type": "image/png" } })
  }
}

export function listItems(answer: Answer): ListItem[] {
  const value = answer.body?.["diagrams"]
  if (!Array.isArray(value)) return []
  const items: ListItem[] = []
  for (const raw of value) {
    const item = record(raw)
    if (!item) continue
    if (typeof item["slug"] !== "string" || typeof item["title"] !== "string") continue
    if (typeof item["version"] !== "number" || typeof item["time"] !== "number" || typeof item["drawn"] !== "boolean") continue
    items.push({ slug: item["slug"], title: item["title"], version: item["version"], time: item["time"], drawn: item["drawn"] })
  }
  return items
}
