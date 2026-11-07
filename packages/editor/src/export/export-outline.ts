import { PDFHexString, PDFName, type PDFDocument, type PDFRef } from "@cantoo/pdf-lib"
import type { ContentsNode } from "../pages/outline-map"

// Writes the table of contents of the export. @cantoo/pdf-lib has no call for
// it, so this code writes the /Outlines tree by hand.
//
// An entry whose page is not in the export is left out. Its children move up
// one level, so a chapter title that the user deleted does not hide the
// sections below it.

interface Item {
  title: string
  index: number
  children: Item[]
}

// `nodes` come from mapOutline (pages/outline-map.ts), for the visible pages
// of the export. `position` is the page number in the export, from 1.
function keptItems(nodes: readonly ContentsNode[]): Item[] {
  const items: Item[] = []
  for (const node of nodes) {
    const children = keptItems(node.children)
    if (node.position === null) items.push(...children)
    else items.push({ title: node.title, index: node.position - 1, children })
  }
  return items
}

function size(items: readonly Item[]): number {
  return items.reduce((sum, item) => sum + 1 + size(item.children), 0)
}

// Returns false when the export has no outline entry.
export function writeOutline(doc: PDFDocument, nodes: readonly ContentsNode[], pageRefs: readonly PDFRef[]): boolean {
  const items = keptItems(nodes).filter((item) => pageRefs[item.index] !== undefined)
  if (items.length === 0) return false
  const context = doc.context
  const rootRef = context.nextRef()

  // Writes the siblings and returns the refs of the first and last one.
  const writeLevel = (siblings: readonly Item[], parentRef: PDFRef): { first: PDFRef; last: PDFRef } => {
    const refs = siblings.map(() => context.nextRef())
    siblings.forEach((item, i) => {
      const dict = context.obj({
        Title: PDFHexString.fromText(item.title),
        Parent: parentRef,
        Dest: [pageRefs[item.index] as PDFRef, PDFName.of("XYZ"), null, null, null],
      })
      const prev = refs[i - 1]
      const next = refs[i + 1]
      if (prev) dict.set(PDFName.of("Prev"), prev)
      if (next) dict.set(PDFName.of("Next"), next)
      const ref = refs[i] as PDFRef
      if (item.children.length > 0) {
        const level = writeLevel(item.children, ref)
        dict.set(PDFName.of("First"), level.first)
        dict.set(PDFName.of("Last"), level.last)
        // A negative count means that the entry is closed.
        dict.set(PDFName.of("Count"), context.obj(-size(item.children)))
      }
      context.assign(ref, dict)
    })
    return { first: refs[0] as PDFRef, last: refs[refs.length - 1] as PDFRef }
  }

  const level = writeLevel(items, rootRef)
  const root = context.obj({ Type: "Outlines", First: level.first, Last: level.last, Count: items.length })
  context.assign(rootRef, root)
  doc.catalog.set(PDFName.of("Outlines"), rootRef)
  return true
}
