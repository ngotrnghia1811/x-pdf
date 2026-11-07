// Page ids and the ink key of a page. Pure code.
//
// WHY the id "p<N>" for page N of the own PDF: the ink of a PDF from before
// unit 1.5 sits in the arrays "page-1", "page-2", ... The id "p3" maps to
// the key "page-3", so old ink keeps its place with no migration.
//
// WHY letters for an added page: a random id of letters never clashes with
// "p" and a number.

export function ownPageId(pageNumber: number): string {
  return `p${pageNumber}`
}

// The PDF page number of an own page id, or null for an added page.
export function ownPageNumber(id: string): number | null {
  return /^p[1-9]\d*$/.test(id) ? Number(id.slice(1)) : null
}

// The key of the top-level Y.Array that holds the strokes of a page.
export function inkKey(id: string): string {
  const own = ownPageNumber(id)
  return own === null ? `page-${id}` : `page-${own}`
}

const LETTERS = "abcdefghijklmnopqrstuvwxyz"

export function randomPageId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12))
  return Array.from(bytes, (b) => LETTERS[b % 26]).join("")
}

// True for a page id that this code can use as a Yjs key and as part of an
// ink key. A device with another version can write anything.
export function isPageId(value: unknown): value is string {
  return typeof value === "string" && /^[a-z]{12}$|^p[1-9]\d*$/.test(value)
}
