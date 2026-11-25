import type * as Y from "yjs"
import { buildPages } from "../pages/page-model"
import { rawPageMaps } from "../pages/page-list"
import { inkDbName, openStoredDoc } from "../storage/yjs-stores"
import { makePlan, type FilePlan, type PlanFile } from "./page-plan"

// The plan of a file that is not open, read from its ink document on this device (unit 4.13,
// Q-A 2:18.3 line 3). WHY: the page list (deleted pages, added pages, blank pages) lives in
// the ink document. The content search must skip the same pages as the search inside the PDF.
//
// - It never opens the PDF. The own page sizes do not matter for a plan, so each page gets a
//   plain size, and `pageCount` of the file names the number of own pages.

const PLAIN = { width: 595, height: 842 }

// The plan of a document, from its page maps. Pure apart from reading `doc`.
export function planOfDoc(file: PlanFile, doc: Y.Doc): FilePlan {
  const sizes = Array.from({ length: file.pageCount }, () => PLAIN)
  return makePlan(file, buildPages(sizes, rawPageMaps(doc)))
}

export async function readStoredPlan(file: PlanFile): Promise<FilePlan> {
  const store = await openStoredDoc(inkDbName(file.id))
  try {
    return planOfDoc(file, store.doc)
  } finally {
    await store.close()
  }
}
