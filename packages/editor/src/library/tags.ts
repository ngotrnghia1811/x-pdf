// The color tags of PDFs and groups (Q-A 8.4 line 1). Pure code.
//
// The 7 colors of Finder. A PDF or a group can have more than one. The tags
// sync as part of the library. x-pdf does not copy them to the Finder tags
// of the files on the Macs (Q-A 8.4 line 2).

export const TAG_COLORS = [
  { tag: "red", name: "Red", color: "#ff3b30" },
  { tag: "orange", name: "Orange", color: "#ff9500" },
  { tag: "yellow", name: "Yellow", color: "#ffcc00" },
  { tag: "green", name: "Green", color: "#34c759" },
  { tag: "blue", name: "Blue", color: "#007aff" },
  { tag: "purple", name: "Purple", color: "#af52de" },
  { tag: "gray", name: "Gray", color: "#8e8e93" },
] as const

export type TagColor = (typeof TAG_COLORS)[number]["tag"]

const ORDER: readonly string[] = TAG_COLORS.map((item) => item.tag)

export function isTagColor(value: unknown): value is TagColor {
  return typeof value === "string" && ORDER.includes(value)
}

// The known tags of a stored value, once each, in the order of TAG_COLORS.
// WHY a check on read: a value from another device or an older build can
// hold anything.
export function cleanTags(value: unknown): TagColor[] {
  if (!Array.isArray(value)) return []
  const set = new Set(value.filter(isTagColor))
  return TAG_COLORS.map((item) => item.tag).filter((tag) => set.has(tag))
}

// The tags after a tap on one color in the menu: it adds or removes it.
export function toggleTag(tags: readonly TagColor[], tag: TagColor): TagColor[] {
  return tags.includes(tag) ? cleanTags(tags.filter((t) => t !== tag)) : cleanTags([...tags, tag])
}

export function tagColor(tag: TagColor): string {
  return (TAG_COLORS.find((item) => item.tag === tag) as { color: string }).color
}

// The color that tints a row: the first tag in the order of TAG_COLORS, or null
// for a row with no tag (Q-A 2:8.5). The dots still show every tag.
export function tintColor(tags: readonly TagColor[]): string | null {
  const first = tags[0]
  return first === undefined ? null : tagColor(first)
}

// The tint of a row in the tree (unit 4.11, Q-A 2:10.2 lines 4 and 5). `inherited` is the tag of
// the nearest open tagged folder that holds the row, or null. A row with its own tag shows its
// own tint. A row with no tag shows the tint of the folder block that it is in.
export interface RowTint {
  tag: TagColor
  inherited: boolean
}

export function rowTint(tags: readonly TagColor[], inherited: TagColor | null): RowTint | null {
  const own = tags[0]
  if (own !== undefined) return { tag: own, inherited: false }
  return inherited === null ? null : { tag: inherited, inherited: true }
}

// The tag that the rows inside an open folder inherit: the first tag of the folder, else the
// tag that the folder inherits. A closed folder has no rows inside, so it passes nothing on.
export function blockTag(tags: readonly TagColor[], inherited: TagColor | null): TagColor | null {
  return tags[0] ?? inherited
}
