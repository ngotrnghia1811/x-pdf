import type { PageEntry } from "../pages/page-model"

// The pages of one file that the content search reads, in view order (unit 4.13, Q-A 2:18.3
// line 1). Pure code.
//
// - WHY a plan for each file: the stored text belongs to a PDF (by SHA-256). The page list
//   belongs to a file: it can delete pages, add pages of other PDFs, and add blank, lined and
//   grid pages. The plan holds the result, so a search skips what the search inside the PDF
//   skips (search-engine.ts, textKey).
// - `view` is the place of the page in the view, from 1. It counts the pages that the search
//   skips, so a tap opens the same page that the person sees.
// - `sha` and `page` name the PDF and its page that hold the text. A joined page names another PDF.

export interface PlanPage {
  view: number
  sha: string
  page: number
}

export interface FilePlan {
  fileId: string
  // The SHA-256 of the PDF of the file and its page count when x-pdf read the plan.
  sha: string
  pageCount: number
  pages: PlanPage[]
}

export interface PlanFile {
  id: string
  sha256: string
  pageCount: number
}

// The pages of the plan. `entries` are the visible pages of the file in view order.
export function planOf(entries: readonly PageEntry[], ownSha: string): PlanPage[] {
  const pages: PlanPage[] = []
  entries.forEach((entry, index) => {
    const view = index + 1
    if (entry.source.kind === "own") pages.push({ view, sha: ownSha, page: entry.source.n })
    else if (entry.source.kind === "joined") pages.push({ view, sha: entry.source.sha256, page: entry.source.n })
  })
  return pages
}

export function makePlan(file: PlanFile, entries: readonly PageEntry[]): FilePlan {
  return { fileId: file.id, sha: file.sha256, pageCount: file.pageCount, pages: planOf(entries, file.sha256) }
}

// True when the plan was read for this PDF. A file with another PDF or another page count
// needs a new plan. WHY the page count too: the folder link can put a new PDF under the same file.
export function planFits(plan: FilePlan | undefined, file: PlanFile): boolean {
  return plan !== undefined && plan.fileId === file.id && plan.sha === file.sha256 && plan.pageCount === file.pageCount
}

// The SHA-256 of every PDF that the plan reads, the own PDF first.
export function planShas(plan: FilePlan): string[] {
  const shas = new Set<string>([plan.sha])
  for (const page of plan.pages) shas.add(page.sha)
  return [...shas]
}

export function samePlan(a: FilePlan, b: FilePlan): boolean {
  if (a.fileId !== b.fileId || a.sha !== b.sha || a.pageCount !== b.pageCount || a.pages.length !== b.pages.length) return false
  return a.pages.every((page, index) => {
    const other = b.pages[index] as PlanPage
    return page.view === other.view && page.sha === other.sha && page.page === other.page
  })
}

// The plan, or null when the value is not a plan. WHY the checks: the value comes from IndexedDB.
export function readPlan(value: unknown): FilePlan | null {
  if (typeof value !== "object" || value === null) return null
  const v = value as Record<string, unknown>
  if (typeof v["fileId"] !== "string" || typeof v["sha"] !== "string" || !Number.isInteger(v["pageCount"]) || !Array.isArray(v["pages"])) return null
  const pages: PlanPage[] = []
  for (const raw of v["pages"] as unknown[]) {
    if (typeof raw !== "object" || raw === null) return null
    const p = raw as Record<string, unknown>
    if (!Number.isInteger(p["view"]) || typeof p["sha"] !== "string" || !Number.isInteger(p["page"])) return null
    pages.push({ view: p["view"] as number, sha: p["sha"], page: p["page"] as number })
  }
  return { fileId: v["fileId"], sha: v["sha"], pageCount: v["pageCount"] as number, pages }
}
