import { tagColor, tintColor, type TagColor } from "../library/tags"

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
// style.css (`.row[data-tint]`). A row with no tag keeps the plain ground.
export function tintRow(row: HTMLElement, tags: readonly TagColor[]): void {
  const color = tintColor(tags)
  if (color === null) return
  row.dataset["tint"] = tags[0] ?? ""
  row.style.setProperty("--row-tint", color)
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
