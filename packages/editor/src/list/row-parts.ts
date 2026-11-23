import { rowTint, tagColor, type TagColor } from "../library/tags"

// Small parts of the rows of the file list.

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

// The space before a row of a nested group, with one thin guide line per
// level, like the Files app (Q-A 8.4 line 5). style.css draws the lines.
export function indent(depth: number): HTMLElement {
  const space = el("span", "indent")
  space.style.setProperty("--depth", String(depth))
  return space
}

// A light tint of the first tag color on a tagged row, open or closed (Q-A 2:8.5). The rule is in
// style.css (`.row[data-tint]`). A row with no tag keeps the plain ground, unless it is inside an
// open tagged folder: `inherited` is the tag of that block (Q-A 2:10.2 lines 4 and 5).
// WHY data-tint-from: a check tells an own tint from a tint of the block.
export function tintRow(row: HTMLElement, tags: readonly TagColor[], inherited: TagColor | null = null): void {
  const tint = rowTint(tags, inherited)
  if (tint === null) return
  row.dataset["tint"] = tint.tag
  if (tint.inherited) row.dataset["tintFrom"] = "folder"
  row.style.setProperty("--row-tint", tagColor(tint.tag))
}

// A tagged folder icon takes its first tag color (Q-A 2:10.2 line 6). The color per theme is
// `--tag-icon-<tag>` (themes.ts, folderIconColor). An untagged folder keeps the blue icon.
export function folderIcon(row: HTMLElement, tags: readonly TagColor[]): void {
  const first = tags[0]
  if (first === undefined) return
  row.dataset["folderTag"] = first
  row.style.setProperty("--folder-icon", `var(--tag-icon-${first})`)
}

// The color tags of a row, as small dots.
export function tagDots(tags: readonly TagColor[]): HTMLElement {
  const dots = el("span", "row-tags")
  for (const tag of tags) {
    const dot = el("span", "tag-dot")
    dot.dataset["tag"] = tag
    dot.style.setProperty("--tag", tagColor(tag))
    dots.append(dot)
  }
  return dots
}

export function menuButton(label: string): HTMLButtonElement {
  const button = el("button", "row-menu", "⋯")
  button.type = "button"
  button.title = label
  button.setAttribute("aria-label", label)
  return button
}
