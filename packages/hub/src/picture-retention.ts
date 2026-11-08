import * as Y from "yjs"

export function retainLibraryPictures(doc: Y.Doc, known: Map<string, Set<string>>): void {
  const files = doc.getMap<unknown>("files")
  for (const id of known.keys()) if (!files.has(id)) known.delete(id)
  files.forEach((entry, id) => {
    if (!(entry instanceof Y.Map)) return
    const value: unknown = entry.get("pictures")
    const current = Array.isArray(value) ? value.filter((sha): sha is string => typeof sha === "string" && /^[0-9a-f]{64}$/.test(sha)) : []
    const retained = known.get(id) ?? new Set<string>()
    for (const sha of current) retained.add(sha)
    known.set(id, retained)
    // WHY: a returning device can replace the plain list while its peer is closed.
    // The hub must retain old pictures without waiting for that peer to return.
    if (retained.size > current.length) entry.set("pictures", [...retained].sort())
  })
}
