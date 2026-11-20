import { fileIdOfRoom } from "./room-name"

// The cleanup rules of the hub, as pure code.
//
// The library names each PDF entry, also an entry in the Trash. The hub keeps
// the ink room and the bytes of every named entry. It deletes the ink room
// and the bytes that no entry names.
//
// An entry names the bytes of its PDF and the bytes of its sources (the other
// PDFs whose pages it uses, unit 1.5). WHY: the joined pages of a PDF must
// still open after the source PDF leaves the Trash.
//
// WHY the two cases:
// - Gone: the hub saw the entry leave the library (Empty Trash). Its ink room
//   and its bytes go at once.
// - Unknown: no entry names the room or the bytes, and the hub never saw an
//   entry for them. A device can upload bytes or ink before its library
//   change arrives, so these go only when they are older than `graceMs`.

export interface CleanupInput {
  // The file id of every entry in the library now, with the SHA-256 of the
  // bytes that it names: its own bytes first, then its sources.
  entries: ReadonlyMap<string, readonly string[]>
  // The entries that left the library, with the SHA-256 that they named.
  gone: ReadonlyMap<string, readonly string[]>
  rooms: readonly { name: string; mtimeMs: number }[]
  files: readonly { sha256: string; mtimeMs: number }[]
  now: number
  graceMs: number
  // The SHA-256 that the diagrams room names (diagram-retention.ts). The
  // hub never deletes these bytes.
  keep?: ReadonlySet<string>
}

export interface CleanupPlan {
  rooms: string[]
  files: string[]
}

export function planCleanup(input: CleanupInput): CleanupPlan {
  const named = new Set([...input.entries.values()].flat())
  const goneSha = new Set([...input.gone.values()].flat())
  const old = (mtimeMs: number): boolean => input.now - mtimeMs > input.graceMs
  const rooms = input.rooms
    .filter((room) => {
      const fileId = fileIdOfRoom(room.name)
      if (fileId === null || input.entries.has(fileId)) return false
      return input.gone.has(fileId) || old(room.mtimeMs)
    })
    .map((room) => room.name)
  const files = input.files
    .filter((file) => !named.has(file.sha256) && !input.keep?.has(file.sha256) && (goneSha.has(file.sha256) || old(file.mtimeMs)))
    .map((file) => file.sha256)
  return { rooms, files }
}

// The entries of the library that left it, from two lists of entries.
export function goneEntries(before: ReadonlyMap<string, readonly string[]>, after: ReadonlyMap<string, readonly string[]>): Map<string, readonly string[]> {
  const gone = new Map<string, readonly string[]>()
  for (const [id, sha256] of before) if (!after.has(id)) gone.set(id, sha256)
  return gone
}

export function rememberEntryBytes(known: Map<string, string[]>, entries: ReadonlyMap<string, readonly string[]>): void {
  // WHY: insert and Empty Trash can arrive before the delayed cleanup runs.
  // Keep those picture hashes so that the deletion needs no grace period.
  for (const [id, bytes] of entries) known.set(id, [...new Set([...(known.get(id) ?? []), ...bytes])])
}
