import { readFile, readdir, stat } from "node:fs/promises"
import path from "node:path"

// Finds the oc2 projects and the OpenChamber workspaces on this Mac (unit 4.8).
//
// A project is a folder with `.opencode-v2/diagrams/` inside. A workspace is a
// folder `.opencode-v2/local/<name>/` with a file ports.env that names the port
// of its OpenChamber server (OC2_UI_PORT). The server of a workspace can serve
// other projects too, so the bridge asks every server (server-choice.ts).
//
// The roots are ~/git_repo and ~/projects, one level deep. X_PDF_DIAGRAM_ROOTS
// (a list split by ":") replaces them. WHY the variable: every check and test
// must use a throwaway folder and never the real workspaces of the user.

export interface Project {
  // The full path of the project folder.
  path: string
  // The name of the folder.
  name: string
}

export interface Workspace {
  name: string
  // The folder that holds `.opencode-v2` (a project folder).
  dir: string
  port: number
}

export function scanRoots(env: NodeJS.ProcessEnv, home: string, test: boolean): string[] {
  const set = env["X_PDF_DIAGRAM_ROOTS"]
  if (set !== undefined) return set.split(":").filter((root) => root !== "")
  // WHY no roots in a test run: it must never reach the real workspaces.
  if (test) return []
  return [path.join(home, "git_repo"), path.join(home, "projects")]
}

export function parsePortsEnv(text: string): number | null {
  for (const line of text.split("\n")) {
    const match = /^\s*(?:export\s+)?OC2_UI_PORT\s*=\s*"?(\d{2,5})"?\s*$/.exec(line)
    if (match?.[1]) {
      const port = Number(match[1])
      if (port > 0 && port < 65536) return port
    }
  }
  return null
}

async function folders(root: string): Promise<string[]> {
  try {
    const entries = await readdir(root, { withFileTypes: true })
    return entries.filter((entry) => entry.isDirectory() && !entry.name.startsWith(".")).map((entry) => path.join(root, entry.name))
  } catch {
    return []
  }
}

async function isFolder(file: string): Promise<boolean> {
  try {
    return (await stat(file)).isDirectory()
  } catch {
    return false
  }
}

export async function scanProjects(roots: readonly string[]): Promise<Project[]> {
  const projects: Project[] = []
  for (const root of roots) {
    for (const dir of await folders(root)) {
      if (await isFolder(path.join(dir, ".opencode-v2", "diagrams"))) projects.push({ path: dir, name: path.basename(dir) })
    }
  }
  return projects
}

export async function scanWorkspaces(roots: readonly string[]): Promise<Workspace[]> {
  const workspaces: Workspace[] = []
  for (const root of roots) {
    for (const dir of await folders(root)) {
      const local = path.join(dir, ".opencode-v2", "local")
      for (const workspace of await folders(local)) {
        try {
          const port = parsePortsEnv(await readFile(path.join(workspace, "ports.env"), "utf8"))
          if (port !== null) workspaces.push({ name: path.basename(workspace), dir, port })
        } catch {
          // WHY: a workspace folder with no ports.env has no server to ask.
        }
      }
    }
  }
  return workspaces
}
