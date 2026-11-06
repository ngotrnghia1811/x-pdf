// The name rules of groups and PDFs, and the sort order of the file list.
//
// WHY these rules: in unit 1.3 each group becomes a folder and each PDF a file
// in /Users/you/Documents/x-pdf. macOS does not allow "/" or ":" in
// a name, a leading "." hides the file in Finder, and names that differ only
// in case are the same name on the Mac disk.

export const MAX_NAME_LENGTH = 200

export type NameCheck = { ok: true; name: string } | { ok: false; reason: string }

export function checkName(raw: string): NameCheck {
  const name = raw.trim()
  if (name === "") return { ok: false, reason: "The name is empty." }
  if (name.length > MAX_NAME_LENGTH) return { ok: false, reason: `The name is longer than ${MAX_NAME_LENGTH} characters.` }
  if (/[/:]/.test(name)) return { ok: false, reason: 'A name cannot contain "/" or ":".' }
  if (name.startsWith(".")) return { ok: false, reason: 'A name cannot start with ".".' }
  return { ok: true, name }
}

export function sameName(a: string, b: string): boolean {
  return a.normalize("NFC").toLowerCase() === b.normalize("NFC").toLowerCase()
}

// The name of a PDF without ".pdf" at the end. The list shows names without it.
export function pdfBaseName(fileName: string): string {
  return fileName.replace(/\.pdf$/i, "")
}

// Natural order, like Finder: "2" comes before "10", and case does not count.
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" })

export function compareNames(a: string, b: string): number {
  return collator.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0)
}

// The first free name: "Notes", then "Notes 2", "Notes 3", and so on.
export function freeName(base: string, taken: (name: string) => boolean): string {
  if (!taken(base)) return base
  for (let n = 2; ; n++) {
    const suffix = ` ${n}`
    const candidate = base.slice(0, MAX_NAME_LENGTH - suffix.length) + suffix
    if (!taken(candidate)) return candidate
  }
}
