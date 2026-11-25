import * as Y from "yjs"
import { cleanTags, type TagColor } from "../library/tags"

// The shape of the "diagrams" room on the hub (unit 4.8).
//
// The room holds four Y.Maps. Each value is a plain value. The owner of a
// key replaces the whole value, so no two devices merge half a value.
//
// - entries: the diagrams of every Mac. The bridge of that Mac writes them.
// - requests: a Save of a device. The bridge of the owning Mac answers it.
// - results: the answer of the bridge, with the id of the request.
// - folders: the color tags of the Mac folders and the project folders (unit 4.13).
//   The key is the id of the folder row, the value is the list of tags. Any device writes it.
//   WHY here and not in an oc2 diagram file: x-pdf never writes a diagram file (Q-A 2:1.5 line 11).
//   The hub and the bridge read only the other three maps, so they ignore this one.
//
// The scene and the PNG picture are bytes in the hub file store under their
// SHA-256, like a PDF. WHY: a scene can have 8 MB, and a Yjs document never
// shrinks. packages/hub/src/diagram-retention.ts reads the fields "sha" and
// "pic" of the entries and the requests, so the cleanup keeps those bytes.

export const DIAGRAMS_ROOM = "diagrams"
// WHY 8 MB: the PUT route of OpenChamber refuses a larger body.
export const MAX_SCENE_BYTES = 8 * 1024 * 1024
// WHY 4 MB: the picture route of OpenChamber refuses a larger body.
export const MAX_PICTURE_BYTES = 4 * 1024 * 1024

export interface DiagramEntry {
  // `${mac}|${project path}|${slug}`.
  key: string
  mac: string
  // The name of the project folder, for the list.
  project: string
  // The full path of the project folder on that Mac.
  path: string
  slug: string
  title: string
  // The version in OpenChamber. A save makes the next number.
  version: number
  // When the diagram changed last, in ms since 1970 (the "time" of OpenChamber).
  time: number
  // False for a draft that the Diagrams tab did not draw yet.
  drawn: boolean
  // The SHA-256 of the scene text, empty for a draft.
  sha: string
  // The SHA-256 of the PNG picture, empty when there is none.
  pic: string
}

export interface SaveRequest {
  id: string
  key: string
  mac: string
  // The version that the edit started from. The PUT sends it as "expected".
  base: number
  sha: string
  pic: string
  device: string
  time: number
  // True for "Keep mine": the base is the current version of the clash answer.
  keep: boolean
}

export type SaveOutcome =
  | { state: "saved"; version: number; time: number }
  | { state: "conflict"; current: number; time: number }
  // The Mac has no running OpenChamber for this project. The bridge tries again.
  | { state: "waiting"; reason: string; time: number }
  // OpenChamber refused the save. The user must save again.
  | { state: "failed"; reason: string; time: number }

export type OutcomeState = SaveOutcome["state"]

const SHA256 = /^[0-9a-f]{64}$/

export function diagramKey(mac: string, path: string, slug: string): string {
  return `${mac}|${path}|${slug}`
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : null
}

const text = (value: unknown): value is string => typeof value === "string"
const whole = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value)
const hashOrEmpty = (value: unknown): value is string => value === "" || (text(value) && SHA256.test(value))

export function asEntry(value: unknown): DiagramEntry | null {
  const r = record(value)
  if (!r) return null
  if (!text(r.key) || !text(r.mac) || !text(r.project) || !text(r.path) || !text(r.slug) || !text(r.title)) return null
  if (!whole(r.version) || !whole(r.time) || typeof r.drawn !== "boolean") return null
  if (!hashOrEmpty(r.sha) || !hashOrEmpty(r.pic)) return null
  return { key: r.key, mac: r.mac, project: r.project, path: r.path, slug: r.slug, title: r.title, version: r.version, time: r.time, drawn: r.drawn, sha: r.sha, pic: r.pic }
}

export function asRequest(value: unknown): SaveRequest | null {
  const r = record(value)
  if (!r) return null
  if (!text(r.id) || !text(r.key) || !text(r.mac) || !text(r.device)) return null
  if (!whole(r.base) || !whole(r.time) || typeof r.keep !== "boolean") return null
  if (!hashOrEmpty(r.sha) || !hashOrEmpty(r.pic)) return null
  return { id: r.id, key: r.key, mac: r.mac, base: r.base, sha: r.sha, pic: r.pic, device: r.device, time: r.time, keep: r.keep }
}

export function asOutcome(value: unknown): SaveOutcome | null {
  const r = record(value)
  if (!r || !whole(r.time)) return null
  if (r.state === "saved" && whole(r.version)) return { state: "saved", version: r.version, time: r.time }
  if (r.state === "conflict" && whole(r.current)) return { state: "conflict", current: r.current, time: r.time }
  if (r.state === "waiting" && text(r.reason)) return { state: "waiting", reason: r.reason, time: r.time }
  if (r.state === "failed" && text(r.reason)) return { state: "failed", reason: r.reason, time: r.time }
  return null
}

export function entryMap(doc: Y.Doc): Y.Map<unknown> {
  return doc.getMap<unknown>("entries")
}

export function requestMap(doc: Y.Doc): Y.Map<unknown> {
  return doc.getMap<unknown>("requests")
}

export function resultMap(doc: Y.Doc): Y.Map<unknown> {
  return doc.getMap<unknown>("results")
}

export function folderMap(doc: Y.Doc): Y.Map<unknown> {
  return doc.getMap<unknown>("folders")
}

// The ids of the folder rows of the Diagrams part (the same ids as the open state of a row).
export function macFolderId(mac: string): string {
  return `mac:${mac}`
}

export function projectFolderId(mac: string, path: string): string {
  return `project:${mac}|${path}`
}

export function readFolderTags(doc: Y.Doc, id: string): TagColor[] {
  return cleanTags(folderMap(doc).get(id))
}

// WHY delete for no tag: the map does not grow with folders that lost their tags. A tag of a
// folder that is gone stays in the map. It is small, and the tag comes back with the folder.
export function writeFolderTags(doc: Y.Doc, id: string, tags: readonly TagColor[]): void {
  const clean = cleanTags(tags)
  doc.transact(() => {
    if (clean.length === 0) folderMap(doc).delete(id)
    else folderMap(doc).set(id, clean)
  })
}

export function readEntries(doc: Y.Doc): DiagramEntry[] {
  const entries: DiagramEntry[] = []
  entryMap(doc).forEach((value) => {
    const entry = asEntry(value)
    if (entry) entries.push(entry)
  })
  return entries
}

export function readEntry(doc: Y.Doc, key: string): DiagramEntry | null {
  return asEntry(entryMap(doc).get(key))
}

export function readRequests(doc: Y.Doc): SaveRequest[] {
  const requests: SaveRequest[] = []
  requestMap(doc).forEach((value) => {
    const request = asRequest(value)
    if (request) requests.push(request)
  })
  return requests.sort((a, b) => a.time - b.time || a.id.localeCompare(b.id))
}

export function readOutcome(doc: Y.Doc, id: string): SaveOutcome | null {
  return asOutcome(resultMap(doc).get(id))
}

export function newRequestId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(10))
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")
}

// The text of a scene as it is stored and hashed.
// WHY JSON.stringify and no pretty print: the same scene gives the same bytes
// on every device, so the SHA-256 is stable.
export function sceneText(scene: unknown): string {
  return JSON.stringify(scene)
}

export function textBytes(value: string): Uint8Array {
  return new TextEncoder().encode(value)
}

export function bytesText(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes)
}

export async function sha256Of(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>)
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("")
}

// The list of the file list: Mac, then project, then diagram.
export interface MacGroup {
  mac: string
  projects: { path: string; project: string; diagrams: DiagramEntry[] }[]
}

export function groupEntries(entries: readonly DiagramEntry[]): MacGroup[] {
  const macs = new Map<string, Map<string, { path: string; project: string; diagrams: DiagramEntry[] }>>()
  for (const entry of entries) {
    const projects = macs.get(entry.mac) ?? new Map()
    const group = projects.get(entry.path) ?? { path: entry.path, project: entry.project, diagrams: [] }
    group.diagrams.push(entry)
    projects.set(entry.path, group)
    macs.set(entry.mac, projects)
  }
  return [...macs.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([mac, projects]) => ({
      mac,
      projects: [...projects.values()]
        .sort((a, b) => a.project.localeCompare(b.project))
        .map((group) => ({ ...group, diagrams: group.diagrams.sort((a, b) => b.time - a.time || a.slug.localeCompare(b.slug)) })),
    }))
}
