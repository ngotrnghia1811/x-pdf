import { spawn } from "node:child_process"
import { TOOL_DIRS } from "./markdown-options"

export class ImportTimeout extends Error {
  constructor() { super("Markdown import took more than 120 seconds. Try a smaller file.") }
}

// WHY: kill the whole process group on timeout, including XeTeX and headless Chrome.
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
      if (child.pid) { try { process.kill(-child.pid, "SIGKILL") } catch { child.kill("SIGKILL") } }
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
