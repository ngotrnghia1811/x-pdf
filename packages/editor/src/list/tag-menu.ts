import { TAG_COLORS, toggleTag, type TagColor } from "../library/tags"
import { showMenu } from "./popup-menu"

// The menu of the 7 color tags (Q-A 8.4 line 1). A tap adds or removes a color. The menu stays
// open, so you can set more than one color. The file list and the Diagrams part use it
// (unit 4.13, Q-A 2:16.5 line 1), so a folder of the Diagrams part has the same menu as a group.
//
// `read` gives the tags now. `write` stores the new tags. The menu reads again after each tap,
// because the row changes under it.
export function showTagMenu(box: DOMRect, read: () => readonly TagColor[], write: (tags: TagColor[]) => void): void {
  const tags = read()
  showMenu(
    box,
    TAG_COLORS.map((tag) => ({
      label: tag.name,
      color: tag.color,
      checked: tags.includes(tag.tag),
      item: `tag-${tag.tag}`,
      run: () => {
        write(toggleTag(tags, tag.tag))
        showTagMenu(box, read, write)
      },
    })),
  )
}
