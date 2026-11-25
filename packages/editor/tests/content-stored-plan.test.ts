import { describe, expect, it } from "vitest"
import * as Y from "yjs"
import { InkDoc } from "../src/ink/ink-doc"
import { ownPageId } from "../src/pages/page-id"
import { PageList } from "../src/pages/page-list"
import { makePlan } from "../src/content-search/page-plan"
import { planOfDoc } from "../src/content-search/stored-plan"

const SIZE = { width: 600, height: 800 }
const OWN = "a".repeat(64)
const OTHER = "b".repeat(64)

function edit(doc: Y.Doc, ownPages: number): PageList {
  const ink = new InkDoc(doc, ownPages)
  return new PageList(ink, Array.from({ length: ownPages }, () => SIZE), OWN)
}

// Page 2 deleted, a blank page after page 1, and two pages of another PDF at the end.
function change(pages: PageList): void {
  pages.remove(ownPageId(2))
  pages.addTemplate(ownPageId(1), "blank", "after")
  pages.addJoined(ownPageId(4), OTHER, [
    { n: 3, width: 600, height: 800 },
    { n: 1, width: 600, height: 800 },
  ])
}

describe("stored plan", () => {
  it("gives the own pages in order for a file with no page list", () => {
    const plan = planOfDoc({ id: "f1", sha256: OWN, pageCount: 3 }, new Y.Doc())
    expect(plan.pages).toEqual([
      { view: 1, sha: OWN, page: 1 },
      { view: 2, sha: OWN, page: 2 },
      { view: 3, sha: OWN, page: 3 },
    ])
  })

  it("builds the same pages as the page list of the view", () => {
    const doc = new Y.Doc()
    const pages = edit(doc, 4)
    change(pages)
    const file = { id: "f1", sha256: OWN, pageCount: 4 }
    expect(planOfDoc(file, doc)).toEqual(makePlan(file, pages.entries()))
  })

  it("skips a deleted page and a blank page, and reads a joined page from its own PDF", () => {
    const doc = new Y.Doc()
    change(edit(doc, 4))
    const plan = planOfDoc({ id: "f1", sha256: OWN, pageCount: 4 }, doc)
    // View: 1 own 1, 2 blank, 3 own 3, 4 own 4, 5 joined 3, 6 joined 1 (page 2 is deleted).
    expect(plan.pages).toEqual([
      { view: 1, sha: OWN, page: 1 },
      { view: 3, sha: OWN, page: 3 },
      { view: 4, sha: OWN, page: 4 },
      { view: 5, sha: OTHER, page: 3 },
      { view: 6, sha: OTHER, page: 1 },
    ])
  })
  // `readStoredPlan` opens the ink store of the browser. The browser check list-search proves it.
})
