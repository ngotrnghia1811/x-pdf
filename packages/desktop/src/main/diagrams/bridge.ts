import WebSocket from "ws"
import * as Y from "yjs"
import {
  DIAGRAMS_ROOM,
  asEntry,
  diagramKey,
  entryMap,
  readOutcome,
  readRequests,
  requestMap,
  resultMap,
  sha256Of,
  textBytes,
  type DiagramEntry,
  type SaveOutcome,
} from "../../../../editor/src/diagrams/diagram-model"
import { hubGet, hubPut } from "../../../../editor/src/diagrams/hub-files"
import { RoomLink } from "../../../../editor/src/sync/room-link"
import { DiagramSource } from "./diagram-source"
import type { Fetch, ListItem } from "./openchamber"
import { processRequest } from "./save-request"
import { scanProjects, scanWorkspaces, type Project } from "./scan"

// The bridge of one Mac (unit 4.8). It links the oc2 workspaces of this Mac to
// the room "diagrams" of the hub.
//
// Each tick:
// 1. Read the diagram list of each project, from a running OpenChamber server
//    or from the files. Upload the scene of a changed diagram to the hub file
//    store. Write the entries of this Mac into the room.
// 2. Answer the save requests for this Mac (save-request.ts).
// 3. Delete answers and requests that nobody took after a day.
//
// WHY a poll: a diagram changes by a save on another device, a Save in the
// Diagrams tab, or an agent write. A poll of a few seconds finds all three
// (Q-A 2:1.5 line 3) and needs no change in OpenChamber (line 11).
//
// Only plain Node code, no Electron: scripts/check-editor-diagrams.mjs runs it
// through bridge-cli.ts.

export interface BridgeOptions {
  mac: string
  roots: readonly string[]
  // The hub address, for example http://127.0.0.1:17027 and ws://127.0.0.1:17027/sync.
  hubHttp: string
  hubWs: string
  pollMs?: number
  log?: (line: string) => void
  request?: Fetch
  now?: () => number
}

const DAY_MS = 24 * 60 * 60 * 1000

function same(entry: DiagramEntry, item: ListItem): boolean {
  return entry.version === item.version && entry.time === item.time && entry.title === item.title && entry.drawn === item.drawn && (!item.drawn || entry.sha !== "")
}

function signature(outcome: SaveOutcome): string {
  return outcome.state === "saved" ? `saved:${outcome.version}` : outcome.state === "conflict" ? `conflict:${outcome.current}` : `${outcome.state}:${outcome.reason}`
}

export class DiagramBridge {
  readonly doc = new Y.Doc()
  private link: RoomLink | null = null
  private timer: ReturnType<typeof setInterval> | null = null
  private running: Promise<void> | null = null
  private stopped = false
  // The outcome that this run wrote last for each request, so a "waiting" answer is written once.
  private readonly written = new Map<string, string>()
  private readonly log: (line: string) => void
  private readonly now: () => number

  constructor(private readonly options: BridgeOptions) {
    this.log = options.log ?? (() => undefined)
    this.now = options.now ?? (() => Date.now())
  }

  start(): void {
    if (this.link) return
    this.link = new RoomLink(this.doc, DIAGRAMS_ROOM, { serverUrl: this.options.hubWs, WebSocketPolyfill: WebSocket as unknown as typeof globalThis.WebSocket })
    this.timer = setInterval(() => void this.tick(), this.options.pollMs ?? 3000)
    void this.tick()
  }

  async stop(): Promise<void> {
    this.stopped = true
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    await this.running?.catch(() => undefined)
    await this.link?.destroy()
    this.link = null
  }

  // One round. A second call while a round runs waits for it.
  tick(): Promise<void> {
    if (this.running) return this.running
    this.running = this.round()
      .catch((error: unknown) => this.log(`diagram bridge: ${error instanceof Error ? error.message : String(error)}`))
      .finally(() => {
        this.running = null
      })
    return this.running
  }

  private async round(): Promise<void> {
    // WHY wait for the first sync: an empty room that did not load yet would make
    // the bridge write every entry again, or delete the ones that it did not see.
    // WHY a push: y-websocket waits up to 30 s between two tries. A tick of a few seconds is faster.
    if (!this.stopped && this.link && !this.link.connected) this.link.reconnectNow()
    if (this.stopped || !this.link?.synced) return
    const [projects, workspaces] = [await scanProjects(this.options.roots), await scanWorkspaces(this.options.roots)]
    const source = new DiagramSource(workspaces, this.options.request)
    await this.syncEntries(projects, source)
    await this.answerRequests(projects, source)
    this.prune()
  }

  private async syncEntries(projects: readonly Project[], source: DiagramSource): Promise<void> {
    const { mac, hubHttp } = this.options
    const entries = entryMap(this.doc)
    const found = new Set<string>()
    const settled = new Set<string>()
    const changes = new Map<string, DiagramEntry>()
    for (const project of projects) {
      const { items, via } = await source.list(project)
      // WHY: an empty list from the files can mean that the folder was not readable.
      if (via === "server" || items.length > 0) settled.add(project.path)
      for (const item of items) {
        const key = diagramKey(mac, project.path, item.slug)
        found.add(key)
        const existing = asEntry(entries.get(key))
        if (existing && same(existing, item)) continue
        const scene = await source.scene(project, item.slug, item.drawn)
        if (scene === null) continue
        let sha = ""
        if (item.drawn && scene !== "") {
          const bytes = textBytes(scene)
          sha = await sha256Of(bytes)
          await hubPut(hubHttp, sha, bytes)
        }
        // WHY keep the picture only for the same version: it shows the scene of that version.
        const pic = existing && existing.version === item.version ? existing.pic : ""
        changes.set(key, { key, mac, project: project.name, path: project.path, slug: item.slug, title: item.title, version: item.version, time: item.time, drawn: item.drawn, sha, pic })
      }
    }
    const folders = new Set(projects.map((project) => project.path))
    this.doc.transact(() => {
      for (const [key, entry] of changes) entries.set(key, entry)
      entries.forEach((value, key) => {
        const entry = asEntry(value)
        if (!entry || entry.mac !== mac || found.has(key)) return
        // Delete only an entry that this run saw as gone: its project was read, or its folder is gone.
        if (settled.has(entry.path) || !folders.has(entry.path)) entries.delete(key)
      })
    })
    if (changes.size > 0) this.log(`diagram bridge: ${changes.size} diagram(s) written to the room`)
  }

  private async answerRequests(projects: readonly Project[], source: DiagramSource): Promise<void> {
    const { mac, hubHttp } = this.options
    for (const request of readRequests(this.doc)) {
      if (request.mac !== mac) continue
      const before = readOutcome(this.doc, request.id)
      if (before && before.state !== "waiting") continue
      const entry = asEntry(entryMap(this.doc).get(request.key))
      const project = entry ? projects.find((candidate) => candidate.path === entry.path) : undefined
      let outcome: SaveOutcome
      let updated: DiagramEntry | null = null
      if (!entry || entry.mac !== mac || !project) {
        outcome = { state: "failed", reason: "This diagram is gone from this Mac.", time: this.now() }
      } else {
        const done = await processRequest(request, { source, project, entry, hubBytes: (sha) => hubGet(hubHttp, sha), now: this.now })
        outcome = done.outcome
        updated = done.entry
      }
      const text = signature(outcome)
      if (this.written.get(request.id) === text && !updated) continue
      this.written.set(request.id, text)
      // WHY one transaction: a device must never see the new version without its answer,
      // because it would load the scene as news and lose its undo history.
      this.doc.transact(() => {
        resultMap(this.doc).set(request.id, outcome)
        if (updated) entryMap(this.doc).set(updated.key, updated)
      })
      this.log(`diagram bridge: request ${request.id.slice(0, 6)} ${outcome.state}`)
    }
  }

  // Deletes the answers and the requests that a device never took.
  private prune(): void {
    const old = this.now() - DAY_MS
    const requests = requestMap(this.doc)
    const results = resultMap(this.doc)
    this.doc.transact(() => {
      results.forEach((value, id) => {
        const outcome = value as { time?: unknown; state?: unknown } | null
        const time = typeof outcome?.time === "number" ? outcome.time : 0
        if (time < old && outcome?.state !== "waiting") {
          results.delete(id)
          requests.delete(id)
          this.written.delete(id)
        }
      })
    })
  }
}
