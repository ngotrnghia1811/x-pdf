// What the Mac agent tells the page about the figure folder (unit 4.14).

export interface FigureFile {
  // "<folder name>/<subfolders>/<file>.png" (figures/figure-path.ts).
  path: string
  size: number
  // The SHA-256 of the PNG bytes on the disk.
  sha256: string
  // The pixel size from the PNG header.
  width: number
  height: number
}

// A PNG that cannot be a figure, with a plain reason like "is empty".
export interface FigureSkip {
  path: string
  reason: string
}

export type FigureScanAnswer =
  | { ok: true; root: string; files: FigureFile[]; skipped: FigureSkip[] }
  | { ok: false; error: string }
