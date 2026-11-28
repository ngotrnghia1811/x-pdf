import { hasWords, queryWords } from "../app/fold-text"
import type { FileInfo, GroupInfo, ItemKind, Library } from "../library/library-model"
import { compareNames } from "../library/names"
import type { TagColor } from "../library/tags"

// The name search and the color filter of the file list (Q-A 8.4 lines 1
// and 3). Pure code.
//
// - The search finds PDFs by name while you type. Case and accents do not
//   count. Each word of the query must be in the name, in any order.
// - A color dot shows the PDFs and the groups with that color tag.
// - Both together: the PDFs whose name matches and that have the color.
// - PDFs in the Trash stay out.

export interface FoundItem {
  kind: ItemKind
  id: string
  name: string
  // The group path, for example "Work / 2026", or "Top level".
  path: string
  file: FileInfo | null
  group: GroupInfo | null
}

export const TOP_LEVEL = "Top level"


// "Work/2026" becomes "Work / 2026". WHY a split on "/": a name cannot hold "/".
export function displayPath(library: Library, groupId: string | null): string {
  return groupId === null ? TOP_LEVEL : library.groupPath(groupId).split("/").join(" / ")
}

// True when the list shows found items and not the tree.
export function isFinding(query: string, color: TagColor | null): boolean {
  return queryWords(query).length > 0 || color !== null
}

export function findItems(library: Library, query: string, color: TagColor | null): FoundItem[] {
  const words = queryWords(query)
  if (words.length === 0 && color === null) return []
  const found: FoundItem[] = []
  if (words.length === 0) {
    for (const { id } of library.groupPaths()) {
      const group = library.group(id)
      if (group && color !== null && group.tags.includes(color)) found.push({ kind: "group", id, name: group.name, path: displayPath(library, group.parentId), file: null, group })
    }
  }
  for (const file of library.pdfFiles()) {
    if (file.trashedAt !== null) continue
    if (color !== null && !file.tags.includes(color)) continue
    if (!hasWords(file.name, words)) continue
    found.push({ kind: "file", id: file.id, name: file.name, path: displayPath(library, file.groupId), file, group: null })
  }
  // Groups first, then PDFs, each by name, like the tree.
  return found.sort((a, b) => (a.kind === b.kind ? compareNames(a.name, b.name) || compareNames(a.path, b.path) : a.kind === "group" ? -1 : 1))
}
