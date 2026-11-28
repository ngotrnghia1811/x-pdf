// The id of a figure entry in the library (unit 4.14).
//
// WHY from the path and not random: the PNG file can change while the figure stays. The ink lives in
// the Yjs room "ink-<id>", so the id must not depend on the bytes. Two devices that see the same
// path also get the same id, so a figure is never added twice. A renamed or moved PNG has a new
// path, so it is a new figure (x-pdf never follows a rename, Q-A 2:16.4). The id has 20 hex
// characters like the random ids of the PDFs, so the route "#/file/<id>" works as it is.

const ID_LENGTH = 20

export async function figureId(figurePath: string): Promise<string> {
  const bytes = new TextEncoder().encode(`x-pdf-figure:${figurePath}`)
  const digest = await crypto.subtle.digest("SHA-256", bytes)
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0"))
    .join("")
    .slice(0, ID_LENGTH)
}
