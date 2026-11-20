import type { SaveOutcome } from "./diagram-model"

// The state of one edit of one diagram on one device, as pure code.
//
// WHY a draft apart from the room: an edit must never get lost (Q-A 2:1.5
// line 2). The draft lives in IndexedDB. It stays there until OpenChamber
// saved it, or until the user chose "Load the new version".
//
// Stages:
// - editing: the scene changed on this device. Nothing was sent.
// - queued: the user saved. The scene waits for the hub (offline, or the
//   upload runs).
// - sent: the save request is in the room. The bridge of the owning Mac
//   answers it. With no answer, the row shows "Not saved yet" (line 6).
// - clash: the diagram changed in OpenChamber while this edit was open
//   (line 4). The user picks "Keep mine" or "Load the new version".
// - failed: OpenChamber refused the save. The user can save again.

export type Stage = "editing" | "queued" | "sent" | "clash" | "failed"

export interface Draft {
  key: string
  // The version that this edit started from.
  base: number
  // The latest edited scene, as text.
  scene: string
  stage: Stage
  // The save request of the stages queued and sent.
  requestId: string
  // The SHA-256 of the scene that the request names.
  sha: string
  // The SHA-256 of the PNG picture that the request names, or "".
  pic: string
  keep: boolean
  // The current version of a clash.
  current: number
  // The reason of a failed save, or of a save that waits for OpenChamber.
  reason: string
  // True when the bridge answered "waiting": no OpenChamber runs for it.
  waiting: boolean
  // True when the user edited again after the Save, while the request is open.
  later: boolean
  changed: number
}

export function startDraft(key: string, base: number, scene: string, now: number): Draft {
  return { key, base, scene, stage: "editing", requestId: "", sha: "", pic: "", keep: false, current: 0, reason: "", waiting: false, later: false, changed: now }
}

// The user changed the scene.
export function edit(draft: Draft, scene: string, now: number): Draft {
  if (draft.stage === "queued" || draft.stage === "sent") return { ...draft, scene, later: true, changed: now }
  if (draft.stage === "failed") return { ...draft, scene, stage: "editing", reason: "", changed: now }
  return { ...draft, scene, changed: now }
}

// The user pressed Save, or left the diagram. `sha` names the scene text and
// `pic` the PNG picture of it, or "".
// A clash needs a choice first, so a Save changes nothing there.
export function save(draft: Draft, requestId: string, sha: string, pic: string, now: number): Draft {
  if (draft.stage === "clash") return draft
  return { ...draft, stage: "queued", requestId, sha, pic, keep: false, reason: "", waiting: false, later: false, changed: now }
}

export function markSent(draft: Draft, requestId: string): Draft {
  if (draft.stage !== "queued" || draft.requestId !== requestId) return draft
  return { ...draft, stage: "sent" }
}

// The bridge answered a request. Returns null when the edit is done.
export function applyOutcome(draft: Draft, requestId: string, outcome: SaveOutcome, now: number): Draft | null {
  if (draft.requestId !== requestId || (draft.stage !== "queued" && draft.stage !== "sent")) return draft
  if (outcome.state === "saved") {
    // WHY keep the later edit: the user drew on after the Save. That edit is
    // new work on top of the saved version.
    return draft.later ? { ...startDraft(draft.key, outcome.version, draft.scene, now) } : null
  }
  if (outcome.state === "conflict") return { ...draft, stage: "clash", current: outcome.current, reason: "", waiting: false }
  if (outcome.state === "waiting") return { ...draft, stage: "sent", waiting: true, reason: outcome.reason }
  return { ...draft, stage: "failed", reason: outcome.reason, waiting: false, requestId: "" }
}

// The version in the room changed, and it came from another source.
export function remoteVersion(draft: Draft, version: number): Draft {
  if ((draft.stage === "editing" || draft.stage === "failed") && version > draft.base) {
    return { ...draft, stage: "clash", current: version, reason: "" }
  }
  if (draft.stage === "clash" && version > draft.current) return { ...draft, current: version }
  return draft
}

// "Keep mine": the same scene, saved over the current version.
// The other version stays in the history of OpenChamber, so nothing is lost.
export function keepMine(draft: Draft, requestId: string, sha: string, pic: string, now: number): Draft {
  if (draft.stage !== "clash") return draft
  return { ...draft, stage: "queued", base: draft.current, requestId, sha, pic, keep: true, reason: "", waiting: false, later: false, changed: now }
}

// The text that the row of the file list shows, or "" when the diagram has no draft.
export function rowNote(draft: Draft | null): string {
  if (!draft) return ""
  if (draft.stage === "clash") return "Changed on another screen. Open it to choose."
  if (draft.stage === "failed") return `Not saved: ${draft.reason}`
  return "Not saved yet"
}
