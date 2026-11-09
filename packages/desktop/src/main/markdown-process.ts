import { execFileSync, spawn } from "node:child_process"
import { TOOL_DIRS } from "./markdown-options"

export class ImportTimeout extends Error {
  constructor() { super("Markdown import took more than 120 seconds. Try a smaller file.") }
}

function stopImport(pid: number): void {
  // WHY: puppeteer can put Chrome in a new process group. Kill descendants before their parent disappears.
  try {
    const rows = execFileSync("/bin/ps", ["-axo", "pid=,ppid="], { encoding: "utf8", timeout: 1000 })
    const children = new Map<number, number[]>()
    for (const row of rows.trim().split("\n")) {
      const [child, parent] = row.trim().split(/\s+/).map(Number)
      if (!child || !parent) continue
      const list = children.get(parent) ?? []
      list.push(child)
      children.set(parent, list)
    }
    const tree = [pid]
    for (let i = 0; i < tree.length; i++) tree.push(...(children.get(tree[i]!) ?? []))
    for (const child of tree.slice(1).reverse()) {
      try { process.kill(-child, "SIGKILL") } catch { /* Not every child leads a group. */ }
      try { process.kill(child, "SIGKILL") } catch { /* The child can have ended already. */ }
    }
  } catch { /* Still stop the direct process group if ps cannot run. */ }
  try { process.kill(-pid, "SIGKILL") } catch {
    try { process.kill(pid, "SIGKILL") } catch { /* The parent can have ended already. */ }
  }
}

// WHY: all conversion steps share one deadline, rather than each getting another 120 seconds.
export function runImportTool(executable: string, args: string[], cwd: string, deadline: number): Promise<string> {
  const remaining = deadline - Date.now()
  if (remaining <= 0) return Promise.reject(new ImportTimeout())
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, { cwd, detached: true, stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, PATH: [...TOOL_DIRS, process.env["PATH"] ?? ""].join(":") } })
    let stdout = ""
    let stderr = ""
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      if (child.pid) stopImport(child.pid)
    }, remaining)
    child.stdout.on("data", (data: Buffer) => { stdout += data.toString() })
    child.stderr.on("data", (data: Buffer) => { if (stderr.length < 128_000) stderr += data.toString() })
    child.once("error", (error) => { clearTimeout(timer); reject(error) })
    child.once("close", (code) => {
      clearTimeout(timer)
      if (timedOut) reject(new ImportTimeout())
      else if (code !== 0) reject(new Error(stderr.trim() || `${executable} failed (exit ${code}).`))
      else resolve(stdout)
    })
  })
}
