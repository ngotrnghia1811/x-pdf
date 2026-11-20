import { MAX_SCENE_BYTES, bytesText, type DiagramEntry, type SaveOutcome, type SaveRequest } from "../../../../editor/src/diagrams/diagram-model"
import type { DiagramSource } from "./diagram-source"
import type { Project } from "./scan"

// The answer to one save request of a device (unit 4.8).
//
// Data loss first: a save always names the version that the edit started from
// ("expected"). OpenChamber answers 409 when the diagram moved on, and writes
// nothing then. "Keep mine" sends the current version of that answer as its
// base, so the other version stays in the history of OpenChamber.
//
// The outcomes:
// - saved: OpenChamber made a new version.
// - conflict: the diagram changed. The device shows the clash bar.
// - waiting: no OpenChamber runs for the project, or it did not answer. The
//   bridge tries again at the next tick, so the device shows "Not saved yet".
// - failed: OpenChamber refused the save. A new try would give the same answer.
//
// WHY no throw: a bad answer must never stop the bridge.

export interface SaveDone {
  outcome: SaveOutcome
  // The entry as it is after a save, or null.
  entry: DiagramEntry | null
}

export interface SaveDeps {
  source: DiagramSource
  project: Project
  entry: DiagramEntry
  // The bytes of a scene or a picture from the hub file store. Null when the hub has no copy.
  hubBytes(sha: string): Promise<Uint8Array | null>
  now(): number
}

export function reasonOf(request: SaveRequest): string {
  const device = request.device.replace(/\s+/g, " ").slice(0, 60)
  const text = request.keep ? `Kept mine in x-pdf on ${device}. It replaced version ${request.base}.` : `Saved in x-pdf on ${device}`
  // WHY 300: the route refuses a longer reason.
  return text.slice(0, 300)
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {}
}

export async function processRequest(request: SaveRequest, deps: SaveDeps): Promise<SaveDone> {
  const at = deps.now()
  const waiting = (reason: string): SaveDone => ({ outcome: { state: "waiting", reason, time: at }, entry: null })
  const failed = (reason: string): SaveDone => ({ outcome: { state: "failed", reason, time: at }, entry: null })

  const saver = await deps.source.saver(deps.project, deps.entry.slug)
  if (!saver) {
    return waiting(deps.source.hasWorkspaces ? "OpenChamber does not run for this project. Start its workspace on this Mac." : "No OpenChamber workspace is linked to this project on this Mac.")
  }

  let bytes: Uint8Array | null
  try {
    bytes = await deps.hubBytes(request.sha)
  } catch {
    return waiting("The hub did not send the scene.")
  }
  if (!bytes) return failed("The hub has no copy of the scene.")
  if (bytes.length > MAX_SCENE_BYTES) return failed("The diagram is larger than 8 MB. OpenChamber cannot save it.")
  let scene: unknown
  try {
    scene = JSON.parse(bytesText(bytes))
  } catch {
    return failed("The scene is not valid JSON.")
  }
  if (!Array.isArray(record(scene)["elements"])) return failed("The scene is not a diagram.")

  const answer = await saver.client.save(deps.project.path, deps.entry.slug, scene, request.base, reasonOf(request))
  if (answer.status === 409) {
    const current = answer.body?.["conflict"]
    return { outcome: { state: "conflict", current: typeof current === "number" ? current : request.base + 1, time: at }, entry: null }
  }
  if (answer.status === 0) return waiting(answer.error)
  if (answer.status === 401) return failed("OpenChamber asks for a login. x-pdf cannot sign in.")
  if (answer.status === 404) return failed("This diagram is gone from OpenChamber.")
  const version = answer.body?.["version"]
  if (answer.status !== 200 || typeof version !== "number") return failed(answer.error || `OpenChamber answered HTTP ${answer.status}.`)

  const diagram = record(answer.body?.["diagram"])
  let pic = deps.entry.pic
  if (request.pic !== "") {
    // WHY a failed picture never fails the save: the Diagrams tab does the same.
    // The agent reads the picture, and it is not part of the diagram.
    try {
      const picture = await deps.hubBytes(request.pic)
      if (picture && (await saver.client.picture(deps.project.path, deps.entry.slug, version, picture)).status === 200) pic = request.pic
    } catch {
      // The save stands.
    }
  }
  const entry: DiagramEntry = {
    ...deps.entry,
    version,
    time: typeof diagram["time"] === "number" ? diagram["time"] : at,
    title: typeof diagram["title"] === "string" ? diagram["title"] : deps.entry.title,
    drawn: true,
    // WHY the sha of the request: the device that saved shows this scene already.
    sha: request.sha,
    pic,
  }
  return { outcome: { state: "saved", version, time: at }, entry }
}
