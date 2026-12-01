import { foldQuery, indexText, rankHits, searchFile, type ContentHit, type IndexedText } from "./hits"
import { nextJob, progress, failKey, type Job, type JobState } from "./jobs"
import { planFits, samePlan, type FilePlan, type PlanFile } from "./page-plan"
import { makeRecord, type TextRecord } from "./text-record"

// The text index of the file list for the content search (unit 4.13, Q-A 2:18.2 and
// Q-A 2:18.3). One index for each device. It reads the text of each PDF once, in the
// background, one PDF at a time. Impure parts come in through `ContentDeps`, so the unit
// tests run it with fakes.
//
// - WHY not synced: each device reads its own copy of the PDFs. A synced index would use the
//   LAN for text that each device can read by itself, and an old index could lie about a
//   PDF that this device has not got yet.
// - WHY it pauses when a PDF or a diagram is open: the reader must not slow the pen
//   (Q-A 2:18.3 line 3). It also stops in the middle of a PDF at the next page gap
//   (`pageGap`), and goes on with the same PDF when the list shows again.
//   WHY in the middle: a read of a long PDF used the pdf.js worker while a PDF opened, and
//   its first page did not draw within 20 s in a WebKit check (aki-main, 2026-11-25).

// The pause between two jobs, so that the list and the pen stay free.
export const JOB_GAP_MS = 60
// The poll of a page gap while a PDF or a diagram is open.
export const PAUSED_POLL_MS = 250
// The wait after a change of a page list, before x-pdf reads the plan again.
// WHY: another device that draws sends a change for each stroke.
export const PLAN_DELAY_MS = 1500

export interface ContentFile extends PlanFile {
  groupId: string | null
  name: string
  trashed: boolean
  // The SHA-256 of every PDF that the file keeps: its own and the PDFs of its joined pages.
  named: readonly string[]
}

export interface ContentStore {
  allTexts(): Promise<TextRecord[]>
  putText(record: TextRecord): Promise<void>
  deleteText(sha: string): Promise<void>
  allPlans(): Promise<FilePlan[]>
  putPlan(plan: FilePlan): Promise<void>
  deletePlan(fileId: string): Promise<void>
}

export interface ContentDeps {
  store: ContentStore
  // Every file of the library, also the files in the Trash.
  files(): ContentFile[]
  hasBytes(sha: string): boolean
  // The text of each page of a PDF, or null when the bytes are not here.
  readText(sha: string): Promise<string[] | null>
  // The plan of a file: its visible pages. Null when the file has no page list to read.
  readPlan(file: PlanFile): Promise<FilePlan | null>
  wait(ms: number): Promise<void>
  // Resolves at a quiet moment of the user (input-idle.ts). The reader waits for it before each job.
  idle?(): Promise<void>
}

export interface ContentState {
  // True while the reader has work, and the list is on screen.
  reading: boolean
  // True after the stored text and plans are loaded.
  loaded: boolean
  done: number
  total: number
  // The files that wait for their PDF to arrive on this device.
  missing: number
}

export class ContentIndex {
  private readonly texts = new Map<string, IndexedText>()
  private readonly plans = new Map<string, FilePlan>()
  private readonly stale = new Set<string>()
  private readonly failed = new Set<string>()
  private readonly tickets = new Map<string, number>()
  private readonly listeners = new Set<() => void>()
  private loaded = false
  private active = true
  private running = false
  private stopped = false

  constructor(private readonly deps: ContentDeps) {}

  // Loads the stored text and plans, then starts the reader.
  async start(): Promise<void> {
    const [records, plans] = await Promise.all([this.deps.store.allTexts().catch(() => []), this.deps.store.allPlans().catch(() => [])])
    for (const plan of plans) this.plans.set(plan.fileId, plan)
    for (const record of records) {
      this.texts.set(record.sha, indexText(record.pages))
      // WHY the wait: folding a large text takes time. The list and the pen stay free.
      await this.deps.wait(0)
      if (this.stopped) return
    }
    this.loaded = true
    this.changed()
    await this.update()
  }

  destroy(): void {
    this.stopped = true
    this.listeners.clear()
  }

  onChange(listener: () => void): void {
    this.listeners.add(listener)
  }

  // Call after a change of the library or after a PDF arrived on this device.
  async update(): Promise<void> {
    if (!this.loaded || this.stopped) return
    await this.prune()
    this.changed()
    void this.run()
  }

  // The list is on screen (true), or a PDF or a diagram is open (false).
  setActive(active: boolean): void {
    this.active = active
    if (active) void this.run()
  }

  // The gap between a few pages of one read (readPdfText `pause`). It waits while a PDF or a
  // diagram is open, then for a quiet moment of the user.
  async pageGap(): Promise<void> {
    while (!this.active && !this.stopped) await this.deps.wait(PAUSED_POLL_MS)
    await this.deps.idle?.()
  }

  // The page list of a file changed, for example a page was deleted or another device added
  // a page. The reader reads the plan again after a short wait.
  planChanged(fileId: string): void {
    const ticket = (this.tickets.get(fileId) ?? 0) + 1
    this.tickets.set(fileId, ticket)
    void this.deps.wait(PLAN_DELAY_MS).then(() => {
      if (this.stopped || this.tickets.get(fileId) !== ticket) return
      this.stale.add(fileId)
      void this.run()
    })
  }

  state(): ContentState {
    const files = this.listed()
    const counted = progress(files, this.jobState())
    return {
      reading: this.loaded && this.active && counted.done < counted.total,
      loaded: this.loaded,
      done: counted.done,
      total: counted.total,
      missing: counted.missing,
    }
  }

  // The files with a match, the most matches first. `accept` filters the files, for
  // example by color.
  search(query: string, accept: (file: ContentFile) => boolean): ContentHit[] {
    const folded = foldQuery(query)
    if (folded === "") return []
    const hits: ContentHit[] = []
    const names = new Map<string, string>()
    for (const file of this.listed()) {
      if (!accept(file)) continue
      const plan = this.plans.get(file.id)
      // WHY: a plan of another PDF names pages that this file no longer has.
      if (!planFits(plan, file) || !plan) continue
      const hit = searchFile(plan, (sha) => this.texts.get(sha), folded)
      if (!hit) continue
      hits.push(hit)
      names.set(file.id, file.name)
    }
    return rankHits(hits, (id) => names.get(id) ?? "")
  }

  // The size of the text in memory, in characters. The check reports it.
  chars(): number {
    let total = 0
    for (const text of this.texts.values()) for (const page of text.pages) total += page.original.length
    return total
  }

  // ---- Private ----------------------------------------------------------

  private listed(): ContentFile[] {
    return this.deps.files().filter((file) => !file.trashed)
  }

  private jobState(): JobState {
    return { plans: this.plans, stale: this.stale, texts: new Set(this.texts.keys()), bytes: (sha) => this.deps.hasBytes(sha), failed: this.failed }
  }

  private changed(): void {
    for (const listener of [...this.listeners]) listener()
  }

  // Deletes what no file names any more. WHY the Trash counts: a PDF in the Trash keeps its
  // bytes until the Trash is emptied (docs/manual.md, The PDF folder), so its text stays too and a
  // restore needs no new read.
  private async prune(): Promise<void> {
    const files = this.deps.files()
    const named = new Set<string>()
    const ids = new Set<string>()
    for (const file of files) {
      ids.add(file.id)
      for (const sha of file.named) named.add(sha)
    }
    for (const sha of [...this.texts.keys()]) {
      if (named.has(sha)) continue
      this.texts.delete(sha)
      await this.deps.store.deleteText(sha).catch(() => undefined)
    }
    for (const id of [...this.plans.keys()]) {
      if (ids.has(id)) continue
      this.plans.delete(id)
      this.stale.delete(id)
      await this.deps.store.deletePlan(id).catch(() => undefined)
    }
  }

  private async run(): Promise<void> {
    if (this.running || !this.loaded) return
    this.running = true
    try {
      while (this.active && !this.stopped) {
        // WHY: the reader must not compete with the list or the pen (Q-A 2:18.3 line 3).
        await this.deps.idle?.()
        if (!this.active || this.stopped) break
        const job = nextJob(this.listed(), this.jobState())
        if (!job) break
        await this.work(job)
        this.changed()
        await this.deps.wait(JOB_GAP_MS)
      }
    } finally {
      this.running = false
      this.changed()
    }
  }

  private async work(job: Job): Promise<void> {
    try {
      if (job.kind === "plan") await this.workPlan(job.file)
      else await this.workText(job.sha)
    } catch {
      // WHY not stored: x-pdf tries the file again in the next session.
      this.failed.add(failKey(job))
    }
  }

  private async workPlan(file: PlanFile): Promise<void> {
    const plan = await this.deps.readPlan(file)
    // WHY the fit test: a plan of another PDF would make the same job again and again.
    if (!plan || !planFits(plan, file)) {
      this.failed.add(failKey({ kind: "plan", file }))
      return
    }
    this.stale.delete(file.id)
    const old = this.plans.get(file.id)
    this.plans.set(file.id, plan)
    if (old && samePlan(old, plan)) return
    await this.deps.store.putPlan(plan).catch(() => undefined)
  }

  private async workText(sha: string): Promise<void> {
    const pages = await this.deps.readText(sha)
    if (pages === null) {
      this.failed.add(failKey({ kind: "text", sha }))
      return
    }
    this.texts.set(sha, indexText(pages))
    await this.deps.store.putText(makeRecord(sha, pages)).catch(() => undefined)
  }
}
