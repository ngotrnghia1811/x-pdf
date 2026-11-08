// The change between two texts, for a text field that is bound to a Y.Text.
// Pure code.
//
// WHY a diff: the field gives the new value, not the keys. The Y.Text must
// get the smallest edit. Then two devices that type in the same box merge
// their edits instead of replacing the whole text.

export interface TextEdit {
  // Index in UTF-16 units of the old text.
  index: number
  remove: number
  insert: string
}

const isHigh = (code: number): boolean => code >= 0xd800 && code <= 0xdbff
const isLow = (code: number): boolean => code >= 0xdc00 && code <= 0xdfff

// The edit that turns `before` into `after`, or null if they are the same.
export function diffText(before: string, after: string): TextEdit | null {
  if (before === after) return null
  const max = Math.min(before.length, after.length)
  let start = 0
  while (start < max && before.charCodeAt(start) === after.charCodeAt(start)) start++
  // WHY: an edit never cuts a surrogate pair (an emoji) in two.
  if (start > 0 && isHigh(before.charCodeAt(start - 1))) start--
  let endBefore = before.length
  let endAfter = after.length
  while (endBefore > start && endAfter > start && before.charCodeAt(endBefore - 1) === after.charCodeAt(endAfter - 1)) {
    endBefore--
    endAfter--
  }
  if (endBefore < before.length && isLow(before.charCodeAt(endBefore))) {
    endBefore++
    endAfter++
  }
  return { index: start, remove: endBefore - start, insert: after.slice(start, endAfter) }
}

// Where a position of the old text lands in the new text.
export function mapIndex(position: number, edit: TextEdit): number {
  if (position <= edit.index) return position
  if (position >= edit.index + edit.remove) return position - edit.remove + edit.insert.length
  return edit.index + edit.insert.length
}
