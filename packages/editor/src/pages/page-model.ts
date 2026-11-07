import type { PageSize } from "../viewer/layout"
import { defaultOrderKey, isOrderKey } from "./order-key"
import { inkKey, isPageId, ownPageId, ownPageNumber } from "./page-id"
import { readRotation, shownSize, type Rotation, type Size } from "./rotation"

// The page list of one PDF, built from the five maps in its ink document.
// Pure code. See page-list.ts for the maps and for the changes.
//
// WHY defaults: every page 1..N of the own PDF exists with a default order
// key, rotation 0 and no bookmark. A PDF that nobody changed needs no
// writes. Two devices that change the page list first write the same values.

export type TemplateKind = "blank" | "lined" | "grid"

export type PageSource =
  // Page `n` of the open PDF.
  | { kind: "own"; n: number }
  // Page `n` of another PDF, named by the SHA-256 of its bytes.
  | { kind: "joined"; sha256: string; n: number }
  // A page that x-pdf draws: no PDF bytes.
  | { kind: "template"; template: TemplateKind }

// The value in the map "page-info" of an added page. A plain value that
// never changes (see ink-doc.ts for the reason).
export type PageInfo = { k: "pdf"; sha: string; n: number; w: number; h: number } | { k: TemplateKind; w: number; h: number }

export interface PageEntry {
  id: string
  // The key of the Y.Array that holds the strokes of this page.
  inkKey: string
  source: PageSource
  // The size of the unrotated page, in page units.
  width: number
  height: number
  rotation: Rotation
  orderKey: string
  bookmarked: boolean
}

export interface RawPageMaps {
  info: ReadonlyMap<string, unknown>
  order: ReadonlyMap<string, unknown>
  rotation: ReadonlyMap<string, unknown>
  deleted: ReadonlyMap<string, unknown>
  bookmarks: ReadonlyMap<string, unknown>
}

const MAX_SIDE = 20_000

function side(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0 && value <= MAX_SIDE ? value : null
}

// The info of an added page, or null when the value is not one that this
// code knows. WHY the checks: another version can write another shape.
export function readPageInfo(value: unknown): PageInfo | null {
  if (typeof value !== "object" || value === null) return null
  const v = value as Record<string, unknown>
  const w = side(v["w"])
  const h = side(v["h"])
  if (w === null || h === null) return null
  if (v["k"] === "blank" || v["k"] === "lined" || v["k"] === "grid") return { k: v["k"], w, h }
  if (v["k"] === "pdf" && typeof v["sha"] === "string" && /^[0-9a-f]{64}$/.test(v["sha"]) && Number.isInteger(v["n"]) && (v["n"] as number) >= 1) {
    return { k: "pdf", sha: v["sha"], n: v["n"] as number, w, h }
  }
  return null
}

// The pages in view order, without the deleted ones.
export function buildPages(ownSizes: readonly PageSize[], maps: RawPageMaps): PageEntry[] {
  const entries: PageEntry[] = []
  const add = (id: string, source: PageSource, size: Size, fallbackKey: string): void => {
    if (maps.deleted.get(id) === true) return
    const key = maps.order.get(id)
    entries.push({
      id,
      inkKey: inkKey(id),
      source,
      width: size.width,
      height: size.height,
      rotation: readRotation(maps.rotation.get(id)),
      orderKey: isOrderKey(key) ? key : fallbackKey,
      bookmarked: maps.bookmarks.get(id) === true,
    })
  }
  ownSizes.forEach((size, index) => add(ownPageId(index + 1), { kind: "own", n: index + 1 }, size, defaultOrderKey(index + 1)))
  for (const [id, value] of maps.info) {
    // An own page has no info. A value for it is ignored.
    if (!isPageId(id) || ownPageNumber(id) !== null) continue
    const info = readPageInfo(value)
    if (!info) continue
    const size = { width: info.w, height: info.h }
    // WHY "~": a page with no order key goes to the end. Its ink stays visible.
    const source: PageSource = info.k === "pdf" ? { kind: "joined", sha256: info.sha, n: info.n } : { kind: "template", template: info.k }
    add(id, source, size, "~")
  }
  return entries.sort((a, b) => (a.orderKey < b.orderKey ? -1 : a.orderKey > b.orderKey ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}

// The size of a page as shown, after the rotation.
export function entryShownSize(entry: PageEntry): Size {
  return shownSize({ width: entry.width, height: entry.height }, entry.rotation)
}

// The SHA-256 of every other PDF that the pages of this document use.
// WHY also the deleted pages: Undo can bring a deleted page back, and its
// bytes must still be here then.
export function joinedSources(info: ReadonlyMap<string, unknown>): string[] {
  const shas = new Set<string>()
  for (const [id, value] of info) {
    const page = isPageId(id) ? readPageInfo(value) : null
    if (page?.k === "pdf") shas.add(page.sha)
  }
  return [...shas].sort()
}
