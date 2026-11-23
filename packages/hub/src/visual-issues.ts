import { randomBytes } from "node:crypto"
import { mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises"
import path from "node:path"

// The visual issue reports on the hub: <data folder>/visual-issues/<id>/ with
// report.json and picture.png.
//
// WHY a folder for each report (Q-A 2:10.4 line 1): a report is one picture
// and a few fields. The files stay easy to read for aki-main and for a person.
// The folder follows X_PDF_DATA_DIR like the rooms and the PDF bytes, so a
// check never touches the reports of the user.
//
// - No route deletes a report. No route reopens a report.
// - A report folder appears whole or not at all: both files go into a hidden
//   temp folder first, then the folder is renamed.

export const COMMENT_LIMIT = 5000
export const NOTE_LIMIT = 2000
export const PICTURE_LIMIT = 4 * 1024 * 1024
export const REPORT_VERSION = 1
// WHY: the id is the UTC time of the report and 6 hex characters. The device
// makes it, so a report that waits offline keeps its id (Q-A 2:10.4 line 3).
export const ID_FORM = /^\d{8}T\d{6}Z-[0-9a-f]{6}$/
export const PICTURE_PREFIX = "data:image/png;base64,"
const PNG_START = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

export interface VisualIssue {
  version: number
  id: string
  status: "Open" | "Resolved"
  comment: string
  screen: string
  device: string
  window: { width: number; height: number }
  theme: string
  zoom: number | null
  createdAt: string
  picture: { file: string; width: number; height: number; bytes: number }
  resolution: { note: string; time: string } | null
}

export interface VisualIssueList {
  open: number
  resolved: number
  reports: VisualIssue[]
}

export interface NewReport {
  id: string
  comment: string
  screen: string
  device: string
  window: { width: number; height: number }
  theme: string
  zoom: number | null
  createdAt: string
  picture: Buffer
  pictureSize: { width: number; height: number }
}

export type Checked<T> = { ok: true; value: T } | { ok: false; status: number; error: string }

// The id of a report that was sent without one, for example by curl.
export function issueId(time: Date): string {
  return `${time.toISOString().slice(0, 19).replace(/[-:]/g, "")}Z-${randomBytes(3).toString("hex")}`
}

// The width and the height of a PNG, from its IHDR chunk. Null for other bytes.
export function pngSizeOf(bytes: Buffer): { width: number; height: number } | null {
  if (bytes.length < 24 || !bytes.subarray(0, 8).equals(PNG_START) || bytes.toString("latin1", 12, 16) !== "IHDR") return null
  const width = bytes.readUInt32BE(16)
  const height = bytes.readUInt32BE(20)
  return width > 0 && height > 0 ? { width, height } : null
}

// Open reports first, then resolved ones. Newest first in each group.
export function reportOrder(a: VisualIssue, b: VisualIssue): number {
  const group = (report: VisualIssue): number => (report.status === "Open" ? 0 : 1)
  return group(a) - group(b) || b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id)
}

const bad = (error: string, status = 400): { ok: false; status: number; error: string } => ({ ok: false, status, error })

function textField(value: unknown, name: string, max: number): Checked<string> {
  if (typeof value !== "string") return bad(`The report field "${name}" must be text.`)
  const text = value.trim()
  if (text.length < 1 || text.length > max) return bad(`The report field "${name}" must have 1 to ${max} characters.`)
  return { ok: true, value: text }
}

function sizeField(value: unknown, name: string): Checked<number> {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 100000) return bad(`The report field "${name}" must be a whole number from 1 to 100000.`)
  return { ok: true, value }
}

// Checks the body of a create request. `now` is the time of the hub, for a
// report that has no time of its own.
export function checkNewReport(body: unknown, now: Date): Checked<NewReport> {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return bad("The body must be a JSON object.")
  const fields = body as Record<string, unknown>
  const comment = textField(fields["comment"], "comment", COMMENT_LIMIT)
  if (!comment.ok) return bad(`Write a comment of 1 to ${COMMENT_LIMIT} characters.`)
  const screen = textField(fields["screen"], "screen", 80)
  if (!screen.ok) return screen
  const device = fields["device"] === undefined ? { ok: true as const, value: "unknown" } : textField(fields["device"], "device", 80)
  if (!device.ok) return device
  const theme = textField(fields["theme"], "theme", 40)
  if (!theme.ok) return theme
  const win = fields["window"]
  if (typeof win !== "object" || win === null) return bad('The report field "window" must hold a width and a height.')
  const width = sizeField((win as Record<string, unknown>)["width"], "window.width")
  if (!width.ok) return width
  const height = sizeField((win as Record<string, unknown>)["height"], "window.height")
  if (!height.ok) return height
  const zoomValue = fields["zoom"]
  if (zoomValue !== undefined && zoomValue !== null && (typeof zoomValue !== "number" || !Number.isFinite(zoomValue) || zoomValue <= 0 || zoomValue > 100)) return bad('The report field "zoom" must be a number above 0, or null.')
  const idValue = fields["id"]
  if (idValue !== undefined && (typeof idValue !== "string" || !ID_FORM.test(idValue))) return bad('The report field "id" has the wrong form.')
  const createdValue = fields["createdAt"]
  let createdAt = now.toISOString()
  if (createdValue !== undefined) {
    const time = typeof createdValue === "string" ? new Date(createdValue) : null
    if (!time || Number.isNaN(time.getTime())) return bad('The report field "createdAt" must be an ISO 8601 time.')
    createdAt = time.toISOString()
  }
  const picture = fields["picture"]
  if (typeof picture !== "string" || !picture.startsWith(PICTURE_PREFIX)) return bad("The picture must be a PNG data address (data:image/png;base64,...).")
  const bytes = Buffer.from(picture.slice(PICTURE_PREFIX.length), "base64")
  if (bytes.length > PICTURE_LIMIT) return bad("The picture is larger than 4 MB. Select a smaller area.", 413)
  const pictureSize = pngSizeOf(bytes)
  if (!pictureSize) return bad("The picture is not a PNG.")
  return {
    ok: true,
    value: {
      id: idValue ?? issueId(new Date(createdAt)),
      comment: comment.value,
      screen: screen.value,
      device: device.value,
      window: { width: width.value, height: height.value },
      theme: theme.value,
      zoom: typeof zoomValue === "number" ? zoomValue : null,
      createdAt,
      picture: bytes,
      pictureSize,
    },
  }
}

export function checkNote(body: unknown): Checked<string> {
  if (body === undefined || body === null) return { ok: true, value: "" }
  if (typeof body !== "object" || Array.isArray(body)) return bad("The body must be a JSON object.")
  const note = (body as Record<string, unknown>)["note"]
  if (note === undefined) return { ok: true, value: "" }
  if (typeof note !== "string" || note.trim().length > NOTE_LIMIT) return bad(`Write a resolution note of at most ${NOTE_LIMIT} characters.`)
  return { ok: true, value: note.trim() }
}

export type ResolveResult = { ok: true; report: VisualIssue } | { ok: false; status: 404 | 409; error: string }

export class VisualIssueStore {
  readonly dir: string
  // WHY a chain: two resolves at the same time must give one 200 and one 409.
  private chain: Promise<unknown> = Promise.resolve()

  constructor(dataDir: string) {
    this.dir = path.join(dataDir, "visual-issues")
  }

  async read(id: string): Promise<VisualIssue | null> {
    if (!ID_FORM.test(id)) return null
    try {
      const report = JSON.parse(await readFile(path.join(this.dir, id, "report.json"), "utf8")) as VisualIssue
      return report.id === id ? report : null
    } catch {
      return null
    }
  }

  async picture(id: string): Promise<Buffer | null> {
    if (!(await this.read(id))) return null
    try {
      return await readFile(path.join(this.dir, id, "picture.png"))
    } catch {
      return null
    }
  }

  async list(status: "Open" | "Resolved" | null): Promise<VisualIssueList> {
    let names: string[]
    try {
      names = await readdir(this.dir)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
      names = []
    }
    const all: VisualIssue[] = []
    for (const name of names) {
      const report = await this.read(name)
      if (report) all.push(report)
    }
    all.sort(reportOrder)
    return {
      open: all.filter((report) => report.status === "Open").length,
      resolved: all.filter((report) => report.status === "Resolved").length,
      reports: status ? all.filter((report) => report.status === status) : all,
    }
  }

  // Stores a report. The same id twice gives the stored report and changes
  // nothing (Q-A 2:10.4 line 3: a device can send a report twice).
  async create(input: NewReport): Promise<{ report: VisualIssue; created: boolean }> {
    const stored = await this.read(input.id)
    if (stored) return { report: stored, created: false }
    const report: VisualIssue = {
      version: REPORT_VERSION,
      id: input.id,
      status: "Open",
      comment: input.comment,
      screen: input.screen,
      device: input.device,
      window: input.window,
      theme: input.theme,
      zoom: input.zoom,
      createdAt: input.createdAt,
      picture: { file: "picture.png", width: input.pictureSize.width, height: input.pictureSize.height, bytes: input.picture.length },
      resolution: null,
    }
    await mkdir(this.dir, { recursive: true })
    const temp = path.join(this.dir, `.${input.id}.${randomBytes(4).toString("hex")}.tmp`)
    await mkdir(temp)
    try {
      await writeFile(path.join(temp, "picture.png"), input.picture)
      await writeFile(path.join(temp, "report.json"), `${JSON.stringify(report, null, 2)}\n`)
      await rename(temp, path.join(this.dir, input.id))
    } catch (error) {
      await rm(temp, { recursive: true, force: true })
      // WHY: a second create of the same id can win the rename.
      const winner = await this.read(input.id)
      if (winner) return { report: winner, created: false }
      throw error
    }
    return { report, created: true }
  }

  resolve(id: string, note: string, now: Date): Promise<ResolveResult> {
    const run = this.chain.then(() => this.resolveNow(id, note, now))
    this.chain = run.catch(() => undefined)
    return run
  }

  private async resolveNow(id: string, note: string, now: Date): Promise<ResolveResult> {
    const report = await this.read(id)
    if (!report) return { ok: false, status: 404, error: "No report has this id." }
    if (report.status === "Resolved") return { ok: false, status: 409, error: "This report is resolved already." }
    const resolved: VisualIssue = { ...report, status: "Resolved", resolution: { note, time: now.toISOString() } }
    const file = path.join(this.dir, id, "report.json")
    const temp = `${file}.${randomBytes(4).toString("hex")}.tmp`
    await writeFile(temp, `${JSON.stringify(resolved, null, 2)}\n`)
    await rename(temp, file)
    return { ok: true, report: resolved }
  }
}
