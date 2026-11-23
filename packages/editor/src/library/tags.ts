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
