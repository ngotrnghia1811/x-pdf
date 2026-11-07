import type { PageEntry } from "./page-model"
import { ownPageId } from "./page-id"

// The table of contents of a PDF, mapped to the page list. Pure code.
//
// The PDF holds destinations in its own page numbers. After a delete, a move
// or an added page, the position of a page in the view differs. An entry goes
// to the page by its id, and it shows the position in the view.

// An entry of the outline that the PDF holds. `pageNumber` is the PDF page
// number from 1, or null when the entry has no page.
export interface OutlineItem {
  title: string
  pageNumber: number | null
  items: OutlineItem[]
}

export interface ContentsNode {
  title: string
  // The id of the page that a tap goes to, or null.
  target: string | null
  // The place of the page in the view, from 1, or null.
  position: number | null
  // The page is deleted from the view. The entry shows grey and does nothing.
  deleted: boolean
  children: ContentsNode[]
}

export function mapOutline(items: readonly OutlineItem[], visible: readonly PageEntry[]): ContentsNode[] {
  const positions = new Map(visible.map((entry, index) => [entry.id, index + 1]))
  const walk = (list: readonly OutlineItem[]): ContentsNode[] =>
    list.map((item) => {
      const id = item.pageNumber === null ? null : ownPageId(item.pageNumber)
      const position = id === null ? null : (positions.get(id) ?? null)
      return {
        title: item.title,
        target: position === null ? null : id,
        position,
        deleted: id !== null && position === null,
        children: walk(item.items),
      }
    })
  return walk(items)
}
