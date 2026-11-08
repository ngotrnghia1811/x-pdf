import { degrees, EncryptedPDFError, PDFArray, PDFDict, PDFDocument, PDFName, PDFPage, type PDFFont, type PDFRef, type PDFImage } from "@cantoo/pdf-lib"
import type { ContentsNode } from "../pages/outline-map"
import { writeOutline } from "./export-outline"
import { planSources, planTakes, type ExportPage } from "./export-plan"
import { inkContent, inkMatrix, templateContent } from "./ink-content"
import { hasText, textContent } from "./text-content"
import { addComments } from "./comment-content"
import { pageRotate, pageScale, visibleBox } from "./page-box"
import { addContent } from "./pdf-content"
import { HIGHLIGHTER_ALPHA } from "../app/presets"
import { addPictures } from "./picture-content"

// Writes the export: a new PDF of the whole file with the page list and the
// ink drawn in (Q-A 12.5 line 2).
//
// The PDF is new, and the original bytes are only read. WHY a new document:
// @cantoo/pdf-lib keeps every object that it has read. A page that the user
// deleted must not stay in the file, so the export copies only the kept pages.

export class ExportError extends Error {}

// A PDF of the file is not on this device yet.
export class NotOnDeviceError extends ExportError {
  constructor() {
    super("Not on this device yet")
  }
}

export interface BuildOptions {
  // The PDF bytes by SHA-256, or null when they are not on this device.
  loadBytes: (sha256: string) => Promise<Uint8Array | null>
  // The table of contents of the own PDF, mapped to the pages of the export.
  outline?: readonly ContentsNode[]
  // The bytes of the font of the text boxes. Called only when a text box has
  // a letter to write.
  loadFont?: () => Promise<Uint8Array>
  // Lets the page breathe. The default waits for the next task of the browser.
  yieldNow?: () => Promise<void>
}

// WHY a time limit: a yield after each page would add a delay of 4 ms or more
// for each page in a browser, but no yield would freeze the page on a big PDF.
function makeYielder(custom: (() => Promise<void>) | undefined): () => Promise<void> {
  if (custom) return custom
  let last = Date.now()
  return async () => {
    if (Date.now() - last < 20) return
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    last = Date.now()
  }
}

const GOTO = PDFName.of("GoTo")

// Cuts what ties a page to the rest of its PDF, in the copy of the PDF that
// is in memory (never in the original bytes).
// WHY: the copy code of @cantoo/pdf-lib follows every reference. A link to
// another page would copy that page too, also a page that the user deleted.
// A form field would copy all the fields and all their pages.
function cutPageLinks(page: PDFPage): void {
  const leaf = page.node
  leaf.delete(PDFName.of("B"))
  const annots = leaf.lookupMaybe(PDFName.of("Annots"), PDFArray)
  if (!annots) return
  for (let i = annots.size() - 1; i >= 0; i--) {
    const annot = annots.lookupMaybe(i, PDFDict)
    if (!annot) {
      annots.remove(i)
      continue
    }
    const action = annot.lookupMaybe(PDFName.of("A"), PDFDict)
    if (annot.has(PDFName.of("Dest")) || action?.lookup(PDFName.of("S")) === GOTO) {
      annots.remove(i)
      continue
    }
    annot.delete(PDFName.of("Parent"))
    annot.delete(PDFName.of("P"))
  }
}

async function openSource(bytes: Uint8Array): Promise<PDFDocument> {
  try {
    return await PDFDocument.load(bytes, { updateMetadata: false })
  } catch (error) {
    if (error instanceof EncryptedPDFError) throw new ExportError("This PDF has a password. x-pdf cannot export it.")
    throw new ExportError("x-pdf cannot read this PDF to export it.")
  }
}

// Copies the pages of each source PDF into the new document.
// Returns the copied page for each page of the plan (null for a template).
async function copySourcePages(out: PDFDocument, pages: readonly ExportPage[], ownSha256: string, options: BuildOptions, wait: () => Promise<void>): Promise<(PDFPage | null)[]> {
  const takes = planTakes(pages)
  const copies: (PDFPage | null)[] = pages.map(() => null)
  for (const sha256 of planSources(pages, ownSha256)) {
    const bytes = await options.loadBytes(sha256)
    if (!bytes) throw new NotOnDeviceError()
    const source = await openSource(bytes)
    await wait()
    const last = Math.max(...pages.map((page, i) => (page.source.kind === "pdf" && page.source.sha256 === sha256 ? (takes[i] as number) : -1)))
    for (let take = 0; take <= last; take++) {
      const members = pages.flatMap((page, i) => (page.source.kind === "pdf" && page.source.sha256 === sha256 && takes[i] === take ? [i] : []))
      const indices = members.map((i) => ((pages[i] as ExportPage).source as { n: number }).n - 1)
      if (indices.some((index) => index < 0 || index >= source.getPageCount())) throw new ExportError("A page of the PDF is missing.")
      for (const index of indices) cutPageLinks(source.getPage(index))
      const copied = await out.copyPages(source, indices)
      members.forEach((i, k) => (copies[i] = copied[k] as PDFPage))
      await wait()
    }
  }
  return copies
}

// Embeds the font of the text boxes with a subset: the file keeps only the
// letters that the text boxes use. No kerning and no ligature, so the advance
// widths are the ones of the screen layout (ink/text-layout.ts).
//
// WHY ccmp and locl off: they split a Vietnamese letter into a base letter and
// a mark. @cantoo/pdf-lib then writes the wrong text for the base glyph (a
// search for "the" would not find "Thẹ"). The font holds each Vietnamese letter
// as one glyph, so the text is complete without them.
async function embedNoteFont(out: PDFDocument, options: BuildOptions): Promise<PDFFont> {
  if (!options.loadFont) throw new ExportError("The font of the text boxes is missing.")
  let bytes: Uint8Array
  try {
    bytes = await options.loadFont()
  } catch {
    throw new ExportError("The font of the text boxes did not load. Try again when the app is online.")
  }
  // WHY a dynamic import: the reader of fonts is large, and most exports
  // hold no text box.
  const fontkit = await import("@cantoo/fontkit")
  out.registerFontkit((fontkit.default ?? fontkit) as Parameters<PDFDocument["registerFontkit"]>[0])
  return out.embedFont(bytes, { subset: true, features: { kern: false, liga: false, clig: false, calt: false, ccmp: false, locl: false } })
}

export async function buildExportPdf(pages: readonly ExportPage[], ownSha256: string, options: BuildOptions): Promise<Uint8Array> {
  const wait = makeYielder(options.yieldNow)
  const out = await PDFDocument.create()
  const copies = await copySourcePages(out, pages, ownSha256, options, wait)
  const font = pages.some((plan) => hasText(plan.items)) ? await embedNoteFont(out, options) : null
  // WHY once: every page that has a highlighter stroke points to this state.
  // WHY Multiply (Q-A 15.4): the highlight is a background, like on the screen.
  // Black text under it stays black in Preview and Acrobat.
  let highlighter: PDFRef | null = null
  const highlighterState = (): PDFRef => (highlighter ??= out.context.register(out.context.obj({ Type: "ExtGState", ca: HIGHLIGHTER_ALPHA, CA: HIGHLIGHTER_ALPHA, BM: "Multiply" })))
  const refs: PDFRef[] = []
  const pictures = new Map<string, PDFImage>()

  for (const [i, plan] of pages.entries()) {
    const copy = copies[i] ?? null
    const page = copy ? out.addPage(copy) : out.addPage([plan.width, plan.height])
    refs.push(page.ref)
    // The ink space: the page as pdf.js shows it, before the turn of the user.
    let matrix = inkMatrix({ x0: 0, y0: 0, x1: plan.width, y1: plan.height }, 0, 1)
    let pdfRotate = 0
    if (copy) {
      const box = visibleBox(page.getMediaBox(), page.getCropBox())
      pdfRotate = pageRotate(page.getRotation().angle)
      matrix = inkMatrix(box, pdfRotate, pageScale(box, pdfRotate, plan.width))
    } else if (plan.source.kind === "template") {
      const lines = templateContent(plan.source.template, plan.width, plan.height)
      if (lines !== "") addContent(page, lines)
    }
    if (plan.rotation !== 0) page.setRotation(degrees((pdfRotate + plan.rotation) % 360))
    await addPictures(out, page, plan.items, matrix, pictures, options.loadBytes, () => new NotOnDeviceError())
    if (plan.strokes.length > 0 || plan.items.length > 0) {
      const lit = plan.strokes.some((stroke) => stroke.tool === "highlighter") || plan.items.some((item) => item.kind === "hl")
      const state = lit ? page.node.newExtGState("GInk", highlighterState()).toString() : ""
      const content = inkContent(plan.strokes, matrix, state, plan.items)
      if (content !== "") addContent(page, content)
    }
    if (font && hasText(plan.items)) {
      const name = page.node.newFontDictionary(font.name, font.ref).toString()
      const text = textContent(plan.items, matrix, name, (line) => font.encodeText(line).toString())
      if (text !== "") addContent(page, text)
    }
    addComments(out, page, plan.items, matrix)
    await wait()
  }

  if (options.outline) writeOutline(out, options.outline, refs)
  return out.save()
}
