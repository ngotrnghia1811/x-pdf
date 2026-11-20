import { readFile, readdir } from "node:fs/promises"
import path from "node:path"
import { sceneText } from "../../../../editor/src/diagrams/diagram-model"
import { OpenChamber, listItems, type Answer, type Fetch, type ListItem } from "./openchamber"
import type { Project, Workspace } from "./scan"
import { chooseServer, type Candidate } from "./server-choice"

// Reads the diagrams of one project (unit 4.8).
//
// - A running OpenChamber server that answers for the project is the source.
// - With no such server, the bridge reads the two files of each diagram,
//   read only: `<slug>.json` (title, version, time, drawn) and `<slug>.excalidraw`
//   (the scene). Then x-pdf still shows the diagram, and a save waits (line 6).

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/

export const validSlug = (slug: string): boolean => slug.length <= 60 && SLUG.test(slug)

function folderOf(project: Project): string {
  return path.join(project.path, ".opencode-v2", "diagrams")
}

export async function listFromFiles(project: Project): Promise<ListItem[]> {
  const items: ListItem[] = []
  let names: string[] = []
  try {
    names = await readdir(folderOf(project))
  } catch {
    return items
  }
  for (const name of names) {
    if (!name.endsWith(".json")) continue
    const slug = name.slice(0, -".json".length)
    if (!validSlug(slug)) continue
    try {
      const meta: unknown = JSON.parse(await readFile(path.join(folderOf(project), name), "utf8"))
      const record = (typeof meta === "object" && meta !== null ? meta : {}) as Record<string, unknown>
      if (typeof record["title"] !== "string" || typeof record["version"] !== "number") continue
      items.push({ slug, title: record["title"], version: record["version"], time: typeof record["time"] === "number" ? record["time"] : 0, drawn: record["drawn"] === true })
    } catch {
      // WHY: a file that is half written, or not JSON, is not a diagram yet.
    }
  }
  return items
}

export async function sceneFromFile(project: Project, slug: string): Promise<string | null> {
  if (!validSlug(slug)) return null
  try {
    return sceneText(JSON.parse(await readFile(path.join(folderOf(project), `${slug}.excalidraw`), "utf8")))
  } catch {
    return null
  }
}

export class DiagramSource {
  private readonly clients = new Map<number, OpenChamber>()
  // WHY a cache: one tick asks the same server for the same project more than once.
  // The bridge makes a new DiagramSource for each tick, so no answer gets old.
  private readonly lists = new Map<string, Promise<Answer>>()

  constructor(
    private readonly workspaces: readonly Workspace[],
    private readonly request: Fetch = fetch,
  ) {}

  private client(port: number): OpenChamber {
    let client = this.clients.get(port)
    if (!client) {
      client = new OpenChamber(port, this.request)
      this.clients.set(port, client)
    }
    return client
  }

  private ask(port: number, project: Project): Promise<Answer> {
    const key = `${port}|${project.path}`
    let answer = this.lists.get(key)
    if (!answer) {
      answer = this.client(port).list(project.path)
      this.lists.set(key, answer)
    }
    return answer
  }

  // The servers that answer 200 for the project, best first. `all` false stops
  // at the first one, which is enough to read a list.
  async servers(project: Project, all: boolean, slug?: string): Promise<Candidate[]> {
    const ordered = chooseOrder(project.path, this.workspaces)
    const found: Candidate[] = []
    const ports = new Set<number>()
    for (const workspace of ordered) {
      if (ports.has(workspace.port)) continue
      ports.add(workspace.port)
      const client = this.client(workspace.port)
      const answer = await this.ask(workspace.port, project)
      if (answer.status !== 200) continue
      let versionCount = 0
      if (all && slug) {
        const detail = await client.read(project.path, slug)
        const count = detail.body?.["versionCount"]
        if (detail.status === 200 && typeof count === "number") versionCount = count
      }
      for (const same of ordered.filter((other) => other.port === workspace.port)) found.push({ workspace: same, versionCount })
      if (!all) break
    }
    return found
  }

  async list(project: Project): Promise<{ items: ListItem[]; via: "server" | "files" }> {
    const [first] = await this.servers(project, false)
    if (first) {
      const answer = await this.ask(first.workspace.port, project)
      if (answer.status === 200) return { items: listItems(answer), via: "server" }
    }
    return { items: await listFromFiles(project), via: "files" }
  }

  // The scene text of a diagram, "" for a draft that is not drawn, null when unreadable.
  async scene(project: Project, slug: string, drawn: boolean): Promise<string | null> {
    if (!drawn) return ""
    const [first] = await this.servers(project, false)
    if (first) {
      const answer = await this.client(first.workspace.port).read(project.path, slug)
      const scene = answer.body?.["scene"]
      if (answer.status === 200 && typeof scene === "object" && scene !== null) return sceneText(scene)
    }
    return sceneFromFile(project, slug)
  }

  // The server that must save a diagram, or null when none runs.
  async saver(project: Project, slug: string): Promise<{ client: OpenChamber; workspace: Workspace } | null> {
    const candidates = await this.servers(project, true, slug)
    const chosen = chooseServer(project.path, candidates)
    return chosen ? { client: this.client(chosen.workspace.port), workspace: chosen.workspace } : null
  }

  // True when any workspace with a port exists. Tells "no workspace" from "not running".
  get hasWorkspaces(): boolean {
    return this.workspaces.length > 0
  }
}

// The workspaces of the project folder first, then the others by port.
function chooseOrder(project: string, workspaces: readonly Workspace[]): Workspace[] {
  return [...workspaces].sort((a, b) => {
    const aOwn = a.dir === project
    const bOwn = b.dir === project
    if (aOwn !== bOwn) return aOwn ? -1 : 1
    return a.port - b.port
  })
}
