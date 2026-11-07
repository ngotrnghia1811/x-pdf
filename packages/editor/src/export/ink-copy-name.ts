// The name rule of the ink copies (Q-A 12.5 line 3).
//
// An ink copy is the export of a PDF, written next to the original on a Mac:
// "name.pdf" gives "name (ink).pdf". Pure code, shared by the folder link, the
// Mac app and the export.
//
// WHY one rule in one file: the folder link must never read an ink copy as a
// new PDF, and the export must write the exact name that the link skips.

const SUFFIX = " (ink).pdf"
const PATTERN = /\s\(ink\)\.pdf$/i

// True for a file name that is an ink copy, for example "Notes (ink).pdf".
// WHY the case-insensitive test: Finder keeps the case that the user types.
export function isInkCopyFile(fileName: string): boolean {
  return PATTERN.test(fileName)
}

// The ink copy of a file path: "Math/Notes.pdf" gives "Math/Notes (ink).pdf".
// Returns null when the path is not a PDF path or is an ink copy itself.
export function inkCopyPath(pdfPath: string): string | null {
  const name = pdfPath.slice(pdfPath.lastIndexOf("/") + 1)
  if (!/\.pdf$/i.test(name) || isInkCopyFile(name)) return null
  return `${pdfPath.slice(0, pdfPath.length - 4)}${SUFFIX}`
}

// The ink copy of a library file name (the name has no ".pdf").
export function inkCopyFileName(name: string): string {
  return `${name}${SUFFIX}`
}
