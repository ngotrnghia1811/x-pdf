import { settingsElement as el, settingsLine, type SettingsSection } from "../settings/settings-dialog"
import type { IssueApi, VisualIssue, VisualIssueList } from "./issue-api"
import { NOTE_LIMIT, timeText } from "./issue-model"
import type { IssueQueue } from "./issue-queue"

// The Settings tab "Visual issues" (Q-A 2:10.3 line 6): the open count, then the open
// reports, then the resolved ones, newest first. A report shows its picture, comment,
// screen, device and time. An open report has a note field and "Mark resolved".
// No button deletes or reopens a report, and no field sets a priority.
//
// WHY a panel object that lives for the whole page: Settings builds every section
// again at each key in its search box. The panel keeps the list, so a key makes no
// request, and a note that the user types is never lost.

const FRESH_MS = 5000
const PICTURE_CACHE = 12

// WHY: a browser gives "Failed to fetch" or "Load failed" when the hub is not reachable. The user needs a sentence.
function errorText(error: unknown): string {
  if (error instanceof DOMException && error.name === "AbortError") return "The hub took too long to answer."
  if (error instanceof TypeError) return "The hub did not answer."
  const text = error instanceof Error ? error.message : String(error)
  return /[.!?]$/.test(text) ? text : `${text}.`
}

export class IssuePanel {
  list: VisualIssueList | null = null
  error: string | null = null
  private loadedAt = 0
  // WHY: a send or a flush changes the list on the hub. The next refresh must ask again, also inside the 5 seconds.
  private stale = false
  private loading: Promise<void> | null = null
  private readonly listeners = new Set<() => void>()
  private readonly notes = new Map<string, string>()
  // The blob address of each picture that was shown. The newest stay.
  private readonly pictures = new Map<string, string>()

  constructor(
    private readonly api: IssueApi,
    private readonly queue: IssueQueue,
    private readonly now: () => number = () => Date.now(),
  ) {
    queue.onChange(() => {
      this.stale = true
      this.emit()
    })
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private emit(): void {
    for (const listener of this.listeners) listener()
  }

  note(id: string): string {
    return this.notes.get(id) ?? ""
  }

  setNote(id: string, text: string): void {
    this.notes.set(id, text)
  }

  waiting(): Promise<number> {
    return this.queue.waiting().then(
      (reports) => reports.length,
      () => 0,
    )
  }

  // Loads the list when it is older than 5 seconds. `force` loads it now.
  refresh(force = false): Promise<void> {
    if (this.loading) return this.loading
    // WHY also after an error: a key in the search box must not ask a hub that is off again.
    if (!force && !this.stale && (this.list || this.error) && this.now() - this.loadedAt < FRESH_MS) return Promise.resolve()
    this.stale = false
    this.loading = this.api
      .list()
      .then(
        (list) => {
          this.list = list
          this.error = null
          this.loadedAt = this.now()
        },
        (error: unknown) => {
          this.error = errorText(error)
          this.loadedAt = this.now()
        },
      )
      .finally(() => {
        this.loading = null
        this.emit()
      })
    return this.loading
  }

  async resolve(id: string): Promise<void> {
    await this.api.resolve(id, this.note(id).trim())
    this.notes.delete(id)
    await this.refresh(true)
  }

  async picture(id: string): Promise<string> {
    const known = this.pictures.get(id)
    if (known) {
      this.pictures.delete(id)
      this.pictures.set(id, known)
      return known
    }
    const url = URL.createObjectURL(await this.api.picture(id))
    this.pictures.set(id, url)
    for (const [oldId, oldUrl] of this.pictures) {
      if (this.pictures.size <= PICTURE_CACHE) break
      URL.revokeObjectURL(oldUrl)
      this.pictures.delete(oldId)
    }
    return url
  }
}

function metaText(report: VisualIssue): string {
  const parts = [report.screen, report.device, `${report.window.width} x ${report.window.height}`, report.theme]
  if (report.zoom !== null) parts.push(`zoom ${Math.round(report.zoom * 100)}%`)
  return parts.join(" · ")
}

function card(panel: IssuePanel, report: VisualIssue): HTMLElement {
  const open = report.status === "Open"
  const node = el("div", "issue-card")
  node.dataset["id"] = report.id
  node.dataset["status"] = report.status
  const head = el("div", "issue-card-head")
  head.append(el("span", `issue-status${open ? " open" : ""}`, report.status), el("span", "issue-time", timeText(report.createdAt)))
  const image = el("img", "issue-picture")
  image.alt = `Picture of the report: ${report.comment.slice(0, 80)}`
  image.loading = "lazy"
  image.width = report.picture.width
  image.height = report.picture.height
  void panel.picture(report.id).then(
    (url) => (image.src = url),
    () => (image.alt = "The picture did not load."),
  )
  const comment = el("p", "issue-card-comment", report.comment)
  comment.dataset["field"] = "issue-comment-text"
  // WHY the comment first: the picture is large. The words must show before the user scrolls.
  node.append(head, comment, image, el("p", "issue-meta", metaText(report)))
  if (report.resolution) {
    const done = el("p", "issue-resolution", `Resolved ${timeText(report.resolution.time)}${report.resolution.note ? `: ${report.resolution.note}` : "."}`)
    done.dataset["field"] = "issue-resolution"
    node.append(done)
    return node
  }
  const note = el("input", "ask-input issue-note")
  note.type = "text"
  note.maxLength = NOTE_LIMIT
  note.placeholder = "Resolution note (optional)"
  note.setAttribute("aria-label", "Resolution note (optional)")
  note.dataset["field"] = "issue-note"
  note.value = panel.note(report.id)
  note.addEventListener("input", () => panel.setNote(report.id, note.value))
  const resolve = el("button", "bar-button", "Mark resolved")
  resolve.type = "button"
  resolve.dataset["action"] = "issue-resolve"
  const problem = el("p", "issue-error")
  problem.hidden = true
  resolve.addEventListener("click", () => {
    resolve.disabled = true
    problem.hidden = true
    panel.resolve(report.id).catch((error: unknown) => {
      problem.textContent = errorText(error)
      problem.hidden = false
      resolve.disabled = false
    })
  })
  const row = el("div", "issue-resolve-row")
  row.append(note, resolve)
  node.append(row, problem)
  return node
}

// A line of the text under the count: the reports that wait on this device.
function waitingText(count: number): string {
  return count === 1 ? "1 report waits on this device. It goes to the hub when you are home." : `${count} reports wait on this device. They go to the hub when you are home.`
}

export function issuesSection(panel: IssuePanel): SettingsSection {
  return {
    id: "issues",
    title: "Visual issues",
    render(body) {
      let stopped = false
      let shown = ""
      const draw = async (): Promise<void> => {
        const waiting = await panel.waiting()
        if (stopped) return
        const { list, error } = panel
        // WHY a signature: a new answer with the same reports must not rebuild the cards.
        const signature = JSON.stringify([list, error, waiting])
        if (signature === shown) return
        shown = signature
        const rows: HTMLElement[] = []
        const count = settingsLine("Reports", list ? `${list.open} open, ${list.resolved} resolved` : error ? "The hub is not reachable." : "Loading...", "issue-count")
        rows.push(count)
        if (list) count.dataset["open"] = String(list.open)
        if (error && !list) {
          const line = settingsLine("Hub", `${error} The list shows when you are home.`, "issue-error")
          rows.push(line)
        }
        if (waiting > 0) rows.push(settingsLine("Waiting", waitingText(waiting), "issue-waiting"))
        for (const report of list?.reports ?? []) rows.push(card(panel, report))
        body.replaceChildren(...rows)
      }
      const stop = panel.onChange(() => void draw())
      void draw()
      void panel.refresh().then(() => draw())
      return () => {
        stopped = true
        stop()
      }
    },
  }
}
