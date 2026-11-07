import { pathKey } from "./folder-plan"
import type { DirRecord, DiskOp, FileRecord, FolderManifest } from "./folder-types"

// The manifest of the folder link: what the link saw last time. The main
// process of the Mac app keeps it in a JSON file. Pure code.

export function emptyManifest(root: string): FolderManifest {
  return { version: 1, root, files: {}, dirs: {}, left: {} }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function fileRecord(value: unknown): FileRecord | null {
  if (!isRecord(value)) return null
  const { path, ino, sha256, size, mtimeMs } = value
  if (typeof path !== "string" || typeof ino !== "number" || typeof sha256 !== "string" || typeof size !== "number" || typeof mtimeMs !== "number") return null
  return { path, ino, sha256, size, mtimeMs }
}

function dirRecord(value: unknown): DirRecord | null {
  if (!isRecord(value)) return null
  const { path, ino } = value
  return typeof path === "string" && typeof ino === "number" ? { path, ino } : null
}

function recordsOf<T>(value: unknown, read: (item: unknown) => T | null): Record<string, T> | null {
  if (!isRecord(value)) return null
  const out: Record<string, T> = {}
  for (const [key, item] of Object.entries(value)) {
    const record = read(item)
    if (!record) return null
    out[key] = record
  }
  return out
}

// The manifest in a file, or null for a missing, broken or foreign manifest.
// WHY null and not an error: null means a first run, and a first run never
// moves anything to the Trash. Never throws.
export function parseManifest(text: string | null, root: string): FolderManifest | null {
  if (text === null) return null
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return null
  }
  if (!isRecord(raw) || raw["version"] !== 1 || raw["root"] !== root) return null
  const files = recordsOf(raw["files"], fileRecord)
  const dirs = recordsOf(raw["dirs"], dirRecord)
  const left = recordsOf(raw["left"], dirRecord)
  if (!files || !dirs || !left) return null
  return { version: 1, root, files, dirs, left }
}

// What a disk change made: the inode of a new folder, or the record of a
// file after the change.
export interface DiskResult {
  ino?: number
  record?: FileRecord
}

// Updates the manifest after a disk change succeeded.
export function applyToManifest(manifest: FolderManifest, op: DiskOp, result: DiskResult): void {
  switch (op.kind) {
    case "mkdir":
      if (result.ino !== undefined) manifest.dirs[op.groupId] = { path: op.path, ino: result.ino }
      break
    case "moveDir":
      manifest.dirs[op.groupId] = { path: op.to, ino: op.ino }
      break
    case "removeDir":
      delete manifest.dirs[op.groupId]
      break
    case "leaveDir":
      delete manifest.dirs[op.groupId]
      manifest.left[pathKey(op.path)] = { path: op.path, ino: op.ino }
      break
    case "writeFile":
    case "replaceFile":
    case "moveFile":
      if (result.record) manifest.files[op.entryId] = result.record
      break
    case "trashFile":
    case "forgetFile":
      delete manifest.files[op.entryId]
      break
    case "recordFile":
      manifest.files[op.entryId] = op.record
      break
    case "recordDir":
      manifest.dirs[op.groupId] = op.record
      break
    case "forgetDir":
      delete manifest.dirs[op.groupId]
      break
    case "forgetLeft":
      delete manifest.left[pathKey(op.path)]
      break
  }
}
