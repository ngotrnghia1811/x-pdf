import type * as Y from "yjs"
import { hasChanges } from "../export/ink-changes"
import type { LoadBytes } from "../export/export-job"
import { withStoredFile, type StoredFile } from "../export/stored-file"
import type { InkDoc } from "../ink/ink-doc"
import type { PageList } from "../pages/page-list"
import { PictureCache } from "../viewer/picture-cache"
import { FigureCopyError, renderFigureCopy } from "./figure-copy"

// One write of the "(ink).png" copy: it reads the PNG, finds the ink of the figure and renders the
// bytes. The write itself belongs to the Mac app (writeFigureCopy).

// The documents of a figure: its ink room and its page list.
export interface FigureParts {
  doc: Y.Doc
  ink: InkDoc
  pageList: PageList
}

export interface FigureCopyDeps {
  readPng(figurePath: string): Promise<Uint8Array>
  // The PDF bytes and the picture bytes of this device.
  loadBytes: LoadBytes
  // The parts of the figure that is open, or null. WHY the open view first: it holds the newest ink.
  open(fileId: string): FigureParts | null
}

// The bytes of the copy. Null when the figure never had ink and `always` is false. WHY: a figure with
// no ink needs no copy, but Export writes one at once (Q-A 2:16.3 line 2).
export async function figureCopyBytes(file: StoredFile & { figure: string }, deps: FigureCopyDeps, always: boolean): Promise<Uint8Array | null> {
  const render = async (parts: FigureParts): Promise<Uint8Array | null> => {
    if (!always && !hasChanges(parts.doc)) return null
    const entry = parts.pageList.entries()[0]
    if (!entry) throw new FigureCopyError("The figure has no page.")
    // WHY after the check: the first sweep of a folder looks at every figure, and most have no ink.
    const png = await deps.readPng(file.figure)
    const pictures = new PictureCache(deps.loadBytes)
    try {
      return await renderFigureCopy(png, parts.ink.content(entry.inkKey), pictures)
    } finally {
      pictures.destroy()
    }
  }
  const open = deps.open(file.id)
  return open ? render(open) : withStoredFile(file, deps.loadBytes, render)
}
