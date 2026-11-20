import * as Y from "yjs"

// The bytes that the diagrams room names, so that the cleanup keeps them.
//
// A diagram entry names its scene (`sha`) and its PNG picture (`pic`). A save
// request names the scene and the picture that a device uploaded. Both are
// plain objects in the Y.Maps "entries" and "requests". The shape is the one
// of packages/editor/src/diagrams/diagram-model.ts.
//
// WHY: a scene or a picture is a file in the hub file store, like a PDF. The
// cleanup deletes every file that no entry names. Without this rule it would
// delete a scene that a device did not download yet, or an edit that waits for
// its Mac to start.

const SHA256 = /^[0-9a-f]{64}$/

function collect(map: Y.Map<unknown>, into: Set<string>): void {
  map.forEach((value) => {
    if (typeof value !== "object" || value === null) return
    const record = value as Record<string, unknown>
    for (const field of ["sha", "pic"]) {
      const sha = record[field]
      if (typeof sha === "string" && SHA256.test(sha)) into.add(sha)
    }
  })
}

export function diagramBytes(doc: Y.Doc): Set<string> {
  const named = new Set<string>()
  collect(doc.getMap<unknown>("entries"), named)
  collect(doc.getMap<unknown>("requests"), named)
  return named
}
