import { joinItems, type TextItemLite } from "../search/page-text"

// The stored text of one PDF for the content search of the file list (unit 4.13, Q-A 2:18.3).
// Pure code.
//
// - One record for each PDF, named by the SHA-256 of its bytes. A changed PDF has a new
//   SHA-256, so x-pdf reads it again by itself. An unchanged PDF is never read twice.
// - `pages[n - 1]` is the text of page n of that PDF, as the PDF prints it. WHY the original
//   letters: a result line shows the text as the PDF has it. The search folds the text
//   in memory (hits.ts), the same way as the search inside a PDF.
// - WHY a version: a later x-pdf can read the text in another way. A record of another
//   version counts as not read.

export const CONTENT_VERSION = 1

// WHY a limit: a broken PDF can hold millions of characters on one page. The store and the
// memory of an iPad must stay small.
export const MAX_PAGE_CHARS = 200_000

export interface TextRecord {
  sha: string
  version: number
  pages: string[]
}

// The text of one page: the items joined as the search inside a PDF joins them, with each
// run of white space cut to one space.
// WHY the cut: the folded text of both searches has one space for any run of white space, so
// the cut changes no match, and the store gets smaller.
export function pageString(items: readonly TextItemLite[]): string {
  return joinItems(items).original.replace(/\s+/gu, " ").trim().slice(0, MAX_PAGE_CHARS)
}

export function makeRecord(sha: string, pages: readonly string[]): TextRecord {
  return { sha, version: CONTENT_VERSION, pages: [...pages] }
}

// The record, or null when the value is not a record of this version.
// WHY the checks: the value comes from IndexedDB, and another version can write another shape.
export function readRecord(value: unknown): TextRecord | null {
  if (typeof value !== "object" || value === null) return null
  const v = value as Record<string, unknown>
  if (typeof v["sha"] !== "string" || v["version"] !== CONTENT_VERSION || !Array.isArray(v["pages"])) return null
  const pages = v["pages"] as unknown[]
  if (!pages.every((page) => typeof page === "string")) return null
  return { sha: v["sha"], version: CONTENT_VERSION, pages: pages as string[] }
}

// The number of characters of a record. The check reports it as the stored size.
export function recordChars(record: TextRecord): number {
  let total = 0
  for (const page of record.pages) total += page.length
  return total
}

// True when the record holds no text on any page, for example a scanned PDF.
export function recordIsEmpty(record: TextRecord): boolean {
  return record.pages.every((page) => page === "")
}
