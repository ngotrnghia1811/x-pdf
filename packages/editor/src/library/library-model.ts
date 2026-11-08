import * as Y from "yjs"
import { readPins, type PinStore } from "../app/pins"
import type { InkTool } from "../ink/stroke-model"
import type { TemplateKind } from "../pages/page-model"
import { MAX_NAME_LENGTH, checkName, compareNames, freeName, sameName } from "./names"
import { cleanTags, type TagColor } from "./tags"

// The library: the PDFs and the groups, in one Yjs document.
//
// - Map "files": file id to a Y.Map with name, sha256, groupId, size,
//   pageCount, addedAt, trashedAt, and from unit 1.4 changedAt and tags, and
//   from unit 1.5 sources, and from unit 2.1 notebook.
// - Map "groups": group id to a Y.Map with name, parentId and tags.
//
// WHY tags as a plain array value: a nested Y.Array under the key "tags"
// that two devices make at the same time loses the tags of one device. A
// plain value is one write. Two devices that change the tags of the same item
// at the same time keep one side, which is accepted (Q-A 8.4).
//
// WHY "sources": a plain array of SHA-256 strings. They name the bytes of
// other PDFs whose pages this PDF uses (joined pages, unit 1.5). The hub and
// every device keep the bytes of a source while any entry names it, also
// after the PDF that owned them goes to the Trash and the Trash is emptied.
// The array is written whole, for the same reason as the tags. The page list
// holds the truth, and the page view writes any missing source again.
//
// WHY "notebook": the page kind (blank, lined or grid) of a PDF that a
// notebook made. The "+" at the end of the Pages tab adds a page of this
// kind. The entry never changes it, so there is one write at the start.
//
// - Map "pins" (unit 1.6): the keys "pen" and "highlighter", each a plain array
//   of "#rrggbb" strings for the pinned colors of the toolbar.
//
// WHY "pins" plain arrays written whole: no nested shared type is made at run
// time, so two devices cannot make the same nested type at the same time. Two
// devices that pin at the same time keep one side, which is fine for a list
// of 12 colors. A library with no saved list shows the start pins (app/pins.ts)
// and writes nothing until the first pin or unpin.
//
// WHY random ids and one Y.Map per entry: one device makes each entry, so two
// devices never make the same nested map at the same time. Two devices can
// change different fields of one entry, and Yjs keeps both changes.
//
// WHY "effective" parents: in unit 1.2 another device can delete a group, or
// two devices can move two groups into each other at the same time. A group or
// a PDF whose group does not exist shows at the top level. In a parent cycle,
// the group with the smallest id shows at the top level, on every device.

export type Result<T = undefined> = { ok: true; value: T } | { ok: false; reason: string }

export interface FileInfo {
  id: string
  name: string
  sha256: string
  groupId: string | null // the effective group: null for the top level
  size: number
  pageCount: number
  addedAt: number
  trashedAt: number | null
  // The time of the last ink change, null when the PDF has no ink change.
  changedAt: number | null
  tags: TagColor[]
  // The SHA-256 of the other PDFs whose pages this PDF uses.
  sources: string[]
  pictures: string[]
  // The page kind of a notebook, null for a PDF that came from outside.
  notebook: TemplateKind | null
}

export interface GroupInfo {
  id: string
  name: string
  parentId: string | null // the effective parent: null for the top level
  tags: TagColor[]
}

export type ItemKind = "file" | "group"

export interface GroupNode extends GroupInfo {
  groups: GroupNode[]
  files: FileInfo[]
}

export interface LibraryTree {
  groups: GroupNode[]
  files: FileInfo[]
}

export interface NewFile {
  name: string
  sha256: string
  size: number
  pageCount: number
  groupId: string | null
  notebook?: TemplateKind
}

type Entry = Y.Map<unknown>

function ok<T>(value: T): Result<T> {
  return { ok: true, value }
}

function fail<T>(reason: string): Result<T> {
  return { ok: false, reason }
}

function text(entry: Entry, key: string): string {
  const value = entry.get(key)
  return typeof value === "string" ? value : ""
}

function idOrNull(entry: Entry, key: string): string | null {
  const value = entry.get(key)
  return typeof value === "string" ? value : null
}

function num(entry: Entry, key: string): number {
  const value = entry.get(key)
  return typeof value === "number" ? value : 0
}

// The sources of an entry. Anything else than a list of SHA-256 strings is dropped.
function cleanSources(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string" && /^[0-9a-f]{64}$/.test(v)) : []
}

function notebookKind(value: unknown): TemplateKind | null {
  return value === "blank" || value === "lined" || value === "grid" ? value : null
}

export function randomEntryId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(10))
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")
}

// A name from the Files app or Finder can break the name rules. The PDF still
// comes in, with the bad characters changed.
export function cleanImportName(raw: string): string {
  const name = raw.replace(/[/:]/g, "-").trim().replace(/^\.+/, "").trim().slice(0, MAX_NAME_LENGTH).trim()
  return name === "" ? "Untitled" : name
}

export class Library implements PinStore {
  readonly files: Y.Map<Entry>
  readonly groups: Y.Map<Entry>
  private readonly pinMap: Y.Map<unknown>
  private readonly keptPictures = new Map<string, Set<string>>()

  constructor(readonly doc: Y.Doc) {
    this.files = doc.getMap("files")
    this.groups = doc.getMap("groups")
    this.pinMap = doc.getMap("pins")
    // WHY the union: two offline inserts can replace the same plain array.
    // Retain each locally known hash and repair the merged list before cleanup.
    this.rememberPictures()
    this.files.observeDeep(() => this.rememberPictures())
  }

  private rememberPictures(): void {
    for (const id of this.keptPictures.keys()) if (!this.files.has(id)) this.keptPictures.delete(id)
    this.files.forEach((entry, id) => {
      const current = cleanSources(entry.get("pictures"))
      const known = this.keptPictures.get(id) ?? new Set<string>()
      for (const sha of current) known.add(sha)
      this.keptPictures.set(id, known)
      if (known.size > current.length) entry.set("pictures", [...known].sort())
    })
  }

  // ---- Pinned colors ----------------------------------------------------

  pins(tool: InkTool): string[] {
    return readPins(this.pinMap.get(tool), tool)
  }

  setPins(tool: InkTool, colors: string[]): void {
    this.doc.transact(() => this.pinMap.set(tool, readPins(colors, tool)))
  }

  onPinsChange(listener: () => void): () => void {
    this.pinMap.observe(listener)
    return () => this.pinMap.unobserve(listener)
  }

  // ---- Reading ----------------------------------------------------------

  // The effective parent of each group. See the WHY note at the top.
  private parents(): Map<string, string | null> {
    const raw = new Map<string, string | null>()
    this.groups.forEach((entry, id) => {
      const parent = idOrNull(entry, "parentId")
      raw.set(id, parent !== null && this.groups.has(parent) ? parent : null)
    })
    const result = new Map<string, string | null>()
    for (const [id, parent] of raw) {
      // Walk up. If the walk comes back to this group, the group is in a cycle.
      const cycle = [id]
      let at = parent
      let inCycle = false
      for (let steps = 0; at !== null && steps <= raw.size; steps++) {
        if (at === id) {
          inCycle = true
          break
        }
        cycle.push(at)
        at = raw.get(at) ?? null
      }
      const cutHere = inCycle && cycle.every((member) => id <= member)
      result.set(id, cutHere ? null : parent)
    }
    return result
  }

  private fileInfo(id: string, entry: Entry): FileInfo {
    const groupId = idOrNull(entry, "groupId")
    const trashedAt = entry.get("trashedAt")
    const changedAt = entry.get("changedAt")
    return {
      id,
      name: text(entry, "name"),
      sha256: text(entry, "sha256"),
      groupId: groupId !== null && this.groups.has(groupId) ? groupId : null,
      size: num(entry, "size"),
      pageCount: num(entry, "pageCount"),
      addedAt: num(entry, "addedAt"),
      trashedAt: typeof trashedAt === "number" ? trashedAt : null,
      changedAt: typeof changedAt === "number" ? changedAt : null,
      tags: cleanTags(entry.get("tags")),
      sources: cleanSources(entry.get("sources")),
      pictures: cleanSources(entry.get("pictures")),
      notebook: notebookKind(entry.get("notebook")),
    }
  }

  file(id: string): FileInfo | null {
    const entry = this.files.get(id)
    return entry ? this.fileInfo(id, entry) : null
  }

  group(id: string): GroupInfo | null {
    const entry = this.groups.get(id)
    if (!entry) return null
    return { id, name: text(entry, "name"), parentId: this.parents().get(id) ?? null, tags: cleanTags(entry.get("tags")) }
  }

  allFiles(): FileInfo[] {
    const list: FileInfo[] = []
    this.files.forEach((entry, id) => list.push(this.fileInfo(id, entry)))
    return list
  }

  tree(): LibraryTree {
    const parents = this.parents()
    const nodes = new Map<string, GroupNode>()
    this.groups.forEach((entry, id) => nodes.set(id, { id, name: text(entry, "name"), parentId: parents.get(id) ?? null, tags: cleanTags(entry.get("tags")), groups: [], files: [] }))
    const top: LibraryTree = { groups: [], files: [] }
    for (const node of nodes.values()) (node.parentId === null ? top : (nodes.get(node.parentId) as GroupNode)).groups.push(node)
    for (const file of this.allFiles()) {
      if (file.trashedAt !== null) continue
      ;(file.groupId === null ? top : (nodes.get(file.groupId) as GroupNode)).files.push(file)
    }
    const sort = (level: LibraryTree): void => {
      level.groups.sort((a, b) => compareNames(a.name, b.name))
      level.files.sort((a, b) => compareNames(a.name, b.name))
      level.groups.forEach(sort)
    }
    sort(top)
    return top
  }

  trash(): FileInfo[] {
    return this.allFiles()
      .filter((file) => file.trashedAt !== null)
      .sort((a, b) => (b.trashedAt ?? 0) - (a.trashedAt ?? 0))
  }

  // "Work/2026" for the group 2026 inside Work.
  groupPath(id: string): string {
    const parents = this.parents()
    const names: string[] = []
    let at: string | null = id
    while (at !== null && names.length <= parents.size) {
      const entry = this.groups.get(at)
      if (!entry) break
      names.unshift(text(entry, "name"))
      at = parents.get(at) ?? null
    }
    return names.join("/")
  }

  // Every group with its path, sorted by path.
  groupPaths(): { id: string; path: string }[] {
    const list: { id: string; path: string }[] = []
    this.groups.forEach((_entry, id) => list.push({ id, path: this.groupPath(id) }))
    return list.sort((a, b) => compareNames(a.path, b.path))
  }

  // True when `id` is `ancestor` or sits inside it.
  isInside(id: string, ancestor: string): boolean {
    const parents = this.parents()
    let at: string | null = id
    for (let steps = 0; at !== null && steps <= parents.size; steps++) {
      if (at === ancestor) return true
      at = parents.get(at) ?? null
    }
    return false
  }

  private groupNameTaken(parentId: string | null, name: string, except?: string): boolean {
    const parents = this.parents()
    for (const [id, parent] of parents) {
      if (id !== except && parent === parentId && sameName(text(this.groups.get(id) as Entry, "name"), name)) return true
    }
    return false
  }

  private fileNameTaken(groupId: string | null, name: string, except?: string): boolean {
    return this.allFiles().some((file) => file.id !== except && file.trashedAt === null && file.groupId === groupId && sameName(file.name, name))
  }

  // ---- Groups -----------------------------------------------------------

  createGroup(rawName: string, parentId: string | null): Result<string> {
    const check = checkName(rawName)
    if (!check.ok) return fail(check.reason)
    if (parentId !== null && !this.groups.has(parentId)) return fail("The parent group does not exist.")
    if (this.groupNameTaken(parentId, check.name)) return fail(`A group named "${check.name}" exists in this place.`)
    const id = randomEntryId()
    this.doc.transact(() => {
      const entry = new Y.Map<unknown>()
      entry.set("name", check.name)
      entry.set("parentId", parentId)
      this.groups.set(id, entry)
    })
    return ok(id)
  }

  renameGroup(id: string, rawName: string): Result {
    const entry = this.groups.get(id)
    if (!entry) return fail("The group does not exist.")
    const check = checkName(rawName)
    if (!check.ok) return fail(check.reason)
    const parent = this.parents().get(id) ?? null
    if (this.groupNameTaken(parent, check.name, id)) return fail(`A group named "${check.name}" exists in this place.`)
    entry.set("name", check.name)
    return ok(undefined)
  }

  moveGroup(id: string, parentId: string | null): Result {
    const entry = this.groups.get(id)
    if (!entry) return fail("The group does not exist.")
    if (parentId !== null) {
      if (!this.groups.has(parentId)) return fail("The target group does not exist.")
      if (this.isInside(parentId, id)) return fail("A group cannot move into itself or into one of its subgroups.")
    }
    if (this.groupNameTaken(parentId, text(entry, "name"), id)) return fail(`A group named "${text(entry, "name")}" exists in the target group.`)
    entry.set("parentId", parentId)
    return ok(undefined)
  }

  // Deletes the group. Its PDFs and subgroups move to its parent. A name that
  // exists in the parent already gets a number ("Notes 2").
  deleteGroup(id: string): Result {
    if (!this.groups.has(id)) return fail("The group does not exist.")
    const parent = this.parents().get(id) ?? null
    const childGroups: string[] = []
    this.groups.forEach((entry, childId) => {
      if (idOrNull(entry, "parentId") === id) childGroups.push(childId)
    })
    const childFiles: string[] = []
    this.files.forEach((entry, fileId) => {
      if (idOrNull(entry, "groupId") === id) childFiles.push(fileId)
    })
    this.doc.transact(() => {
      this.groups.delete(id)
      for (const childId of childGroups) {
        const entry = this.groups.get(childId) as Entry
        const name = freeName(text(entry, "name"), (candidate) => this.groupNameTaken(parent, candidate, childId))
        entry.set("parentId", parent)
        if (name !== text(entry, "name")) entry.set("name", name)
      }
      for (const fileId of childFiles) {
        const entry = this.files.get(fileId) as Entry
        entry.set("groupId", parent)
        if (entry.get("trashedAt") !== null && entry.get("trashedAt") !== undefined) continue
        const name = freeName(text(entry, "name"), (candidate) => this.fileNameTaken(parent, candidate, fileId))
        if (name !== text(entry, "name")) entry.set("name", name)
      }
    })
    return ok(undefined)
  }

  // ---- Files ------------------------------------------------------------

  addFile(input: NewFile, now = Date.now()): string {
    const groupId = input.groupId !== null && this.groups.has(input.groupId) ? input.groupId : null
    const name = freeName(cleanImportName(input.name), (candidate) => this.fileNameTaken(groupId, candidate))
    const id = randomEntryId()
    this.doc.transact(() => {
      const entry = new Y.Map<unknown>()
      entry.set("name", name)
      entry.set("sha256", input.sha256)
      entry.set("groupId", groupId)
      entry.set("size", input.size)
      entry.set("pageCount", input.pageCount)
      entry.set("addedAt", now)
      entry.set("trashedAt", null)
      if (input.notebook) entry.set("notebook", input.notebook)
      this.files.set(id, entry)
    })
    return id
  }

  renameFile(id: string, rawName: string): Result {
    const file = this.file(id)
    if (!file) return fail("The PDF does not exist.")
    const check = checkName(rawName)
    if (!check.ok) return fail(check.reason)
    if (this.fileNameTaken(file.groupId, check.name, id)) return fail(`A PDF named "${check.name}" exists in this group.`)
    ;(this.files.get(id) as Entry).set("name", check.name)
    return ok(undefined)
  }

  moveFile(id: string, groupId: string | null): Result {
    const file = this.file(id)
    if (!file) return fail("The PDF does not exist.")
    if (groupId !== null && !this.groups.has(groupId)) return fail("The target group does not exist.")
    if (this.fileNameTaken(groupId, file.name, id)) return fail(`A PDF named "${file.name}" exists in the target group.`)
    ;(this.files.get(id) as Entry).set("groupId", groupId)
    return ok(undefined)
  }

  trashFile(id: string, now = Date.now()): Result {
    const entry = this.files.get(id)
    if (!entry) return fail("The PDF does not exist.")
    entry.set("trashedAt", now)
    return ok(undefined)
  }

  // Puts the PDF back in its group (or at the top level when the group is
  // gone). A name that exists there already gets a number.
  restoreFile(id: string): Result {
    const file = this.file(id)
    const entry = this.files.get(id)
    if (!file || !entry) return fail("The PDF does not exist.")
    const name = freeName(file.name, (candidate) => this.fileNameTaken(file.groupId, candidate, id))
    this.doc.transact(() => {
      entry.set("trashedAt", null)
      if (name !== file.name) entry.set("name", name)
    })
    return ok(undefined)
  }

  // ---- Unit 1.4: color tags and the time of the last ink change ----------

  setTags(kind: ItemKind, id: string, tags: readonly TagColor[]): Result {
    const entry = (kind === "file" ? this.files : this.groups).get(id)
    if (!entry) return fail(kind === "file" ? "The PDF does not exist." : "The group does not exist.")
    const clean = cleanTags(tags)
    if (clean.length === 0) entry.delete("tags")
    else entry.set("tags", clean)
    return ok(undefined)
  }

  // True when a drop of the item on the target makes a move: the target is
  // not the place of the item now, and a group never goes into itself or
  // into one of its subgroups. The list marks only such targets.
  canMove(kind: ItemKind, id: string, groupId: string | null): boolean {
    if (groupId !== null && !this.groups.has(groupId)) return false
    if (kind === "file") {
      const file = this.file(id)
      return file !== null && file.trashedAt === null && file.groupId !== groupId
    }
    const group = this.group(id)
    if (!group || group.parentId === groupId) return false
    return groupId === null || !this.isInside(groupId, id)
  }

  // Moves a PDF or a group, for a drag to move in the list. The folder link
  // of the Mac app then moves the file or the folder on the disk.
  moveItem(kind: ItemKind, id: string, groupId: string | null): Result {
    return kind === "file" ? this.moveFile(id, groupId) : this.moveGroup(id, groupId)
  }

  // WHY no write when the time is not newer: a late write from a device with
  // a slow clock must not move the date back.
  markChanged(id: string, time: number): void {
    const entry = this.files.get(id)
    if (!entry) return
    const old = entry.get("changedAt")
    if (typeof old === "number" && old >= time) return
    entry.set("changedAt", time)
  }

  // Adds the SHA-256 of PDFs whose pages this PDF uses. Writes only when a
  // value is new.
  addSources(id: string, sha256: readonly string[]): void {
    const entry = this.files.get(id)
    if (!entry) return
    const old = cleanSources(entry.get("sources"))
    const next = [...new Set([...old, ...sha256])].sort()
    if (next.length === old.length) return
    entry.set("sources", next)
  }

  addPictures(id: string, sha256: readonly string[]): void {
    const entry = this.files.get(id)
    if (!entry) return
    const old = cleanSources(entry.get("pictures"))
    const next = [...new Set([...old, ...cleanSources(sha256)])].sort()
    if (next.length !== old.length) entry.set("pictures", next)
  }

  // ---- Changes from the PDF folder of a Mac (unit 1.3) -------------------
  //
  // WHY no refusal: a change in Finder already happened on the disk. The
  // library takes it, and a name that exists gets a number ("Notes 2").

  // A new folder in Finder.
  importGroup(rawName: string, parentId: string | null): string {
    const parent = parentId !== null && this.groups.has(parentId) ? parentId : null
    const name = freeName(cleanImportName(rawName), (candidate) => this.groupNameTaken(parent, candidate))
    const id = randomEntryId()
    this.doc.transact(() => {
      const entry = new Y.Map<unknown>()
      entry.set("name", name)
      entry.set("parentId", parent)
      this.groups.set(id, entry)
    })
    return id
  }

  // A folder renamed or moved in Finder.
  placeGroup(id: string, parentId: string | null, rawName: string): Result {
    const entry = this.groups.get(id)
    if (!entry) return fail("The group does not exist.")
    const parent = parentId !== null && this.groups.has(parentId) ? parentId : null
    if (parent !== null && this.isInside(parent, id)) return fail("A group cannot move into itself or into one of its subgroups.")
    const name = freeName(cleanImportName(rawName), (candidate) => this.groupNameTaken(parent, candidate, id))
    this.doc.transact(() => {
      if (idOrNull(entry, "parentId") !== parent) entry.set("parentId", parent)
      if (text(entry, "name") !== name) entry.set("name", name)
    })
    return ok(undefined)
  }

  // A PDF file renamed or moved in Finder.
  placeFile(id: string, groupId: string | null, rawName: string): Result {
    const entry = this.files.get(id)
    if (!entry) return fail("The PDF does not exist.")
    const group = groupId !== null && this.groups.has(groupId) ? groupId : null
    const name = freeName(cleanImportName(rawName), (candidate) => this.fileNameTaken(group, candidate, id))
    this.doc.transact(() => {
      if (idOrNull(entry, "groupId") !== group) entry.set("groupId", group)
      if (text(entry, "name") !== name) entry.set("name", name)
    })
    return ok(undefined)
  }

  // Another app saved new bytes into the PDF file. The entry keeps its id,
  // so the ink stays, page by page.
  replaceBytes(id: string, bytes: { sha256: string; size: number; pageCount: number }): Result {
    const entry = this.files.get(id)
    if (!entry) return fail("The PDF does not exist.")
    this.doc.transact(() => {
      entry.set("sha256", bytes.sha256)
      entry.set("size", bytes.size)
      entry.set("pageCount", bytes.pageCount)
    })
    return ok(undefined)
  }

  // Removes every PDF in the Trash. It returns the ids of the removed files
  // (their ink goes too) and the fingerprints whose bytes no other file uses.
  emptyTrash(): { fileIds: string[]; unusedSha256: string[] } {
    const trashed = this.trash()
    const fileIds = trashed.map((file) => file.id)
    this.doc.transact(() => {
      for (const id of fileIds) this.files.delete(id)
    })
    const stillUsed = new Set(this.allFiles().flatMap(namedBytes))
    const unusedSha256 = [...new Set(trashed.flatMap(namedBytes))].filter((sha) => !stillUsed.has(sha))
    return { fileIds, unusedSha256 }
  }
}

export function namedBytes(file: Pick<FileInfo, "sha256" | "sources" | "pictures">): string[] {
  return [file.sha256, ...file.sources, ...file.pictures]
}
