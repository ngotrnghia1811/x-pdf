import * as Y from "yjs"

const FIELDS = new Set(["x", "y", "w", "h", "crop"])

export function allowPictureUndoDelete(item: Y.Item): boolean {
  const parent = item.parent
  const key = item.parentSub
  if (!(parent instanceof Y.Map) || parent.get("k") !== "pic" || key === null || !FIELDS.has(key)) return true
  // WHY: Yjs can refuse to restore a field after a remote map conflict.
  // Keep that field instead of making the picture invalid during Undo.
  return parent.get(key) !== item.content.getContent()[0]
}
