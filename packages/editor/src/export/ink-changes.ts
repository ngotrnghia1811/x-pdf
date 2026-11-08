import type * as Y from "yjs"

// What Keep ink copies needs to know about the ink document of a PDF. Pure
// code on a Yjs document.

const PAGE_LIST_MAPS = ["pages-info", "pages-order", "pages-rotation", "pages-deleted"]

// True when the PDF has ink or a page change, now or in the past. WHY: a copy
// is for a PDF that the user changed (Q-A 12.5 line 5). A PDF as it came needs
// none. WHY "in the past": the user can erase the last stroke after a copy
// exists. The copy must then lose that stroke, so an erased array still counts.
// A bookmark changes no page of the export, so it does not count.
// The text boxes, text highlights and comments sit in the maps "items-page-..."
// (ink/item-store.ts). A map that held an item counts, also after a delete.
// WHY getArray and getMap: a document that loads from storage holds its top
// level types as plain placeholders until a call gives them their type.
// WHY the private fields: Yjs keeps the items of a deleted entry there, and
// no public call tells whether an array held an item.
export function hasChanges(doc: Y.Doc): boolean {
  for (const key of [...doc.share.keys()]) {
    if (key.startsWith("page-") && doc.getArray(key)._start !== null) return true
    if (key.startsWith("items-page-") && doc.getMap(key)._map.size > 0) return true
    if (PAGE_LIST_MAPS.includes(key) && doc.getMap(key)._map.size > 0) return true
  }
  return false
}
