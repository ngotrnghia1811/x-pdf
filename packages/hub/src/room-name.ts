// The names of the Yjs rooms on the hub, adapted from x-editor room-name.ts.
//
// - "library": the library document (the PDFs and the groups).
// - "ink-<file id>": the ink of one PDF. A file id has 20 hex characters
//   (randomEntryId in packages/editor/src/library/library-model.ts).
// - "diagrams": the oc2 diagram list, the save requests and their results
//   (packages/editor/src/diagrams/diagram-model.ts).
//
// WHY a closed list: the room name becomes a file name in the hub data folder.
// A strict pattern keeps every other name, and every path trick, out.

export const LIBRARY_ROOM = "library"
export const DIAGRAMS_ROOM = "diagrams"
const INK_ROOM = /^ink-([0-9a-f]{20})$/

export function isRoomName(name: string): boolean {
  return name === LIBRARY_ROOM || name === DIAGRAMS_ROOM || INK_ROOM.test(name)
}

export function inkRoomName(fileId: string): string {
  return `ink-${fileId}`
}

// The file id of an ink room, or null for another name.
export function fileIdOfRoom(name: string): string | null {
  return INK_ROOM.exec(name)?.[1] ?? null
}

// WHY 64 hex characters: the bytes of a PDF go under their SHA-256.
export function isSha256Name(name: string): boolean {
  return /^[0-9a-f]{64}$/.test(name)
}
