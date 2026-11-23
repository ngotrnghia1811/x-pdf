import type { SendOutcome } from "./issue-queue"

// The client of the visual issue routes of the hub (Q-A 2:10.4 line 2).
//
// `base` is the address of the hub for the Mac app (the plain port), or "" for
// the same origin (the iPad page on the HTTPS port).
//
// WHY text/plain for a POST: it needs no preflight on the plain port of the Mac
// app, as for the client log. The hub reads the body as JSON in both cases.
// WHY a time limit: with Wi-Fi up and the hub off, a request can wait for a
// long time. The report then stays in the queue and the next try comes.

export interface VisualIssue {
  version: number
  id: string
  status: "Open" | "Resolved"
  comment: string
  screen: string
  device: string
  window: { width: number; height: number }
  theme: string
  zoom: number | null
  createdAt: string
  picture: { file: string; width: number; height: number; bytes: number }
  resolution: { note: string; time: string } | null
}

export interface VisualIssueList {
  open: number
  resolved: number
  reports: VisualIssue[]
}

const REQUEST_LIMIT_MS = 15_000

async function request(url: string, init: RequestInit = {}): Promise<Response> {
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), REQUEST_LIMIT_MS)
  try {
    return await fetch(url, { ...init, signal: controller.signal, cache: "no-store" })
  } finally {
    window.clearTimeout(timer)
  }
}

async function errorOf(response: Response, fallback: string): Promise<Error> {
  const detail = await response.json().then(
    (body: { error?: string }) => body.error,
    () => undefined,
  )
  return new Error(detail ?? `${fallback} (${response.status}).`)
}

export class IssueApi {
  constructor(private readonly base: string) {}

  private url(path: string): string {
    return `${this.base}/visual-issues${path}`
  }

  async list(): Promise<VisualIssueList> {
    const response = await request(this.url(""), { headers: { accept: "application/json" } })
    if (!response.ok) throw await errorOf(response, "The reports did not load")
    return (await response.json()) as VisualIssueList
  }

  // The picture as a Blob. WHY a fetch and not an <img src>: the page of the
  // Mac app is another origin than the hub, and the fetch has the CORS rule of
  // the hub.
  async picture(id: string): Promise<Blob> {
    const response = await request(this.url(`/${encodeURIComponent(id)}/picture.png`))
    if (!response.ok) throw await errorOf(response, "The picture did not load")
    return response.blob()
  }

  async resolve(id: string, note: string): Promise<VisualIssue> {
    const response = await request(this.url(`/${encodeURIComponent(id)}/resolve`), { method: "POST", headers: { "content-type": "text/plain" }, body: JSON.stringify({ note }) })
    if (!response.ok) throw await errorOf(response, "The report was not marked resolved")
    return (await response.json()) as VisualIssue
  }

  // The answer for the queue: sent (200 or 201), refused for good (400 or 413), or try later.
  async send(body: Record<string, unknown>): Promise<SendOutcome> {
    if (navigator.onLine === false) return { kind: "retry" }
    let response: Response
    try {
      response = await request(this.url(""), { method: "POST", headers: { "content-type": "text/plain" }, body: JSON.stringify(body) })
    } catch {
      return { kind: "retry" }
    }
    if (response.status === 200 || response.status === 201) return { kind: "sent" }
    if (response.status === 400 || response.status === 413) return { kind: "refused", reason: (await errorOf(response, "The hub refused the report")).message }
    // WHY retry for 403, 404 and 5xx: an old hub has no route and a wrong
    // address can change. The report stays on the device.
    return { kind: "retry" }
  }
}
