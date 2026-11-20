import path from "node:path"
import type { Workspace } from "./scan"

// Which OpenChamber server saves a project (unit 4.8).
//
// A project can be served by a workspace of another project folder (the xedit
// server serves x-pdf), and one folder can hold several workspaces (master, cu,
// job). Not every one of them runs. The bridge asks each server for the
// project. A server that answers 200 can save it.
//
// Pick the rule that keeps the history in one place:
// 1. The server with the highest versionCount for the diagram. Its database
//    holds the longest history.
// 2. On a tie, a workspace whose folder is the project folder, or inside it.
// 3. On a tie, the lowest port. WHY: the choice must not change between runs.

export interface Candidate {
  workspace: Workspace
  // The versions that the database of this server holds for the diagram.
  // Zero when the bridge did not ask for the detail.
  versionCount: number
}

function inside(project: string, dir: string): boolean {
  const relative = path.relative(project, dir)
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative))
}

export function chooseServer(project: string, candidates: readonly Candidate[]): Candidate | null {
  const ordered = [...candidates].sort((a, b) => {
    if (a.versionCount !== b.versionCount) return b.versionCount - a.versionCount
    const aInside = inside(project, a.workspace.dir)
    const bInside = inside(project, b.workspace.dir)
    if (aInside !== bInside) return aInside ? -1 : 1
    return a.workspace.port - b.workspace.port || a.workspace.name.localeCompare(b.workspace.name)
  })
  return ordered[0] ?? null
}

// One entry for each port: several workspaces can share a port.
export function distinctPorts(workspaces: readonly Workspace[]): Workspace[] {
  const seen = new Set<number>()
  const out: Workspace[] = []
  for (const workspace of workspaces) {
    if (seen.has(workspace.port)) continue
    seen.add(workspace.port)
    out.push(workspace)
  }
  return out
}
