import { fileIdOfRoom } from "./room-name"

// The cleanup rules of the hub, as pure code.
//
// The library names each PDF entry, also an entry in the Trash. The hub keeps
// the ink room and the bytes of every named entry. It deletes the ink room
// and the bytes that no entry names.
//
// WHY the two cases:
// - Gone: the hub saw the entry leave the library (Empty Trash). Its ink room
//   and its bytes go at once.
// - Unknown: no entry names the room or the bytes, and the hub never saw an
//   entry for them. A device can upload bytes or ink before its library
//   change arrives, so these go only when they are older than `graceMs`.

export interface CleanupInput {
  // The file id and the SHA-256 of every entry in the library now.
  entries: ReadonlyMap<string, string>
  // The entries that left the library, with their SHA-256.
  gone: ReadonlyMap<string, string>
  rooms: readonly { name: string; mtimeMs: number }[]
  files: readonly { sha256: string; mtimeMs: number }[]
  now: number
  graceMs: number
}

export interface CleanupPlan {
  rooms: string[]
  files: string[]
}

export function planCleanup(input: CleanupInput): CleanupPlan {
  const named = new Set(input.entries.values())
  const goneSha = new Set(input.gone.values())
  const old = (mtimeMs: number): boolean => input.now - mtimeMs > input.graceMs
  const rooms = input.rooms
    .filter((room) => {
      const fileId = fileIdOfRoom(room.name)
      if (fileId === null || input.entries.has(fileId)) return false
      return input.gone.has(fileId) || old(room.mtimeMs)
    })
    .map((room) => room.name)
  const files = input.files
    .filter((file) => !named.has(file.sha256) && (goneSha.has(file.sha256) || old(file.mtimeMs)))
    .map((file) => file.sha256)
  return { rooms, files }
}

// The entries of the library that left it, from two lists of entries.
export function goneEntries(before: ReadonlyMap<string, string>, after: ReadonlyMap<string, string>): Map<string, string> {
  const gone = new Map<string, string>()
  for (const [id, sha256] of before) if (!after.has(id)) gone.set(id, sha256)
  return gone
}
