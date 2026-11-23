import { icon } from "../app/icons"
import { testHooks } from "../app/test-hooks"
import { captureArea, type AreaPicture } from "./capture-area"
import { openIssueEditor, type IssueSend } from "./issue-editor"
import { BUTTON_LABEL, EXCLUDE_ATTRIBUTE, TOAST_SAVED, TOAST_SENT, reportId, screenOf, type Area } from "./issue-model"
import type { IssueQueue } from "./issue-queue"
import { showIssueToast } from "./issue-toast"
import { Selection } from "./selection"

// The round button "Report a visual issue" and the selection of an area (Q-A 2:10.3
// lines 1 to 5). It lives on the page body, so it shows on the file list, the PDF
// view and the diagram view, on every device.
//
// - A tap on the button dims the page. A drag selects the area. A second tap stops.
// - Esc drops a drag that runs. With no drag, Esc stops the selection.
// - The tool never draws: the pointer events of the button and of the layer stop at
//   the window, before the PDF and the diagram code can see them (line 1).

export interface ReporterContext {
  queue: IssueQueue
  // Sends one report at once. The fallback when the device cannot keep the report.
  sendNow(body: Record<string, unknown>): Promise<boolean>
  // The name of this device, for example "iPad 3fa9".
  device(): string
  // The name of the theme in use, for example "Dark".
  theme(): string
  log(text: string): void
}

type Phase = "idle" | "selecting" | "capturing" | "editing"

// WHY this retry time: with Wi-Fi up and the hub off, the browser sends no event
// when the home Wi-Fi comes back. The waiting reports try again by the clock.
const RETRY_MS = 20_000
const retryMs = (): number => testHooks().issueRetryMs ?? RETRY_MS

function mark(node: HTMLElement): void {
  node.setAttribute(EXCLUDE_ATTRIBUTE, "true")
  node.dataset["noDraw"] = ""
}

export class VisualIssueReporter {
  private phase: Phase = "idle"
  private button: HTMLButtonElement | null = null
  private layer: HTMLElement | null = null
  private box: HTMLElement | null = null
  private hint: HTMLElement | null = null
  private hintText: HTMLElement | null = null
  private selection = new Selection(
    () => window.innerWidth,
    () => window.innerHeight,
  )
  private pointer: number | null = null
  private token = 0
  private editor: { close(): void } | null = null
  private retryTimer = 0
  // The area of the picture that is being made. The box stays on the screen meanwhile.
  private capturingArea: Area | null = null

  constructor(private readonly context: ReporterContext) {}

  get state(): Phase {
    return this.phase
  }

  start(): void {
    if (this.button) return
    const button = document.createElement("button")
    button.type = "button"
    button.className = "issue-button"
    button.dataset["action"] = "report-issue"
    button.setAttribute("aria-label", BUTTON_LABEL)
    button.title = BUTTON_LABEL
    mark(button)
    button.append(icon("report", "icon"))
    button.addEventListener("click", () => this.toggle())
    document.body.append(button)
    this.button = button

    for (const type of ["pointerdown", "pointermove", "pointerup", "pointercancel"]) window.addEventListener(type, this.onPointer, true)
    for (const type of ["touchstart", "touchmove", "touchend", "touchcancel"]) window.addEventListener(type, this.onTouch, true)
    window.addEventListener("keydown", this.onKey, true)
    // WHY these triggers: a report that waits goes to the hub as soon as the device can reach it.
    window.addEventListener("online", () => void this.flush())
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") void this.flush()
    })
    void this.flush()
  }

  // Sends the waiting reports. When some still wait, the next try comes by the clock.
  async flush(): Promise<void> {
    window.clearTimeout(this.retryTimer)
    await this.context.queue.flush()
    const left = await this.context.queue.waiting().catch(() => [])
    if (left.length > 0) this.retryTimer = window.setTimeout(() => void this.flush(), retryMs())
  }

  private toggle(): void {
    if (this.phase === "idle") this.select()
    else if (this.phase === "selecting" || this.phase === "capturing") this.stop()
  }

  private select(): void {
    this.phase = "selecting"
    this.selection.cancel()
    const layer = document.createElement("div")
    layer.className = "issue-layer"
    layer.dataset["phase"] = "selecting"
    mark(layer)
    const box = document.createElement("div")
    box.className = "issue-box"
    box.hidden = true
    const hint = document.createElement("div")
    hint.className = "issue-layer-hint"
    const text = document.createElement("span")
    const cancel = document.createElement("button")
    cancel.type = "button"
    cancel.className = "bar-button"
    cancel.textContent = "Cancel"
    cancel.dataset["action"] = "issue-layer-cancel"
    cancel.addEventListener("click", () => this.stop())
    hint.append(text, cancel)
    layer.append(box, hint)
    document.body.append(layer)
    this.layer = layer
    this.box = box
    this.hint = hint
    this.hintText = text
    this.button?.setAttribute("aria-pressed", "true")
    this.render()
  }

  // Back to idle. Drops a picture that is still being made.
  private stop(): void {
    this.token += 1
    this.phase = "idle"
    this.selection.cancel()
    this.capturingArea = null
    this.pointer = null
    this.layer?.remove()
    this.layer = this.box = this.hint = this.hintText = null
    this.button?.removeAttribute("aria-pressed")
  }

  private render(): void {
    const { layer, box, hint, hintText } = this
    if (!layer || !box || !hint || !hintText) return
    layer.dataset["phase"] = this.phase
    const area = this.phase === "capturing" ? this.capturingArea : this.selection.area
    box.hidden = area === null
    layer.classList.toggle("has-box", area !== null)
    if (area) {
      box.style.left = `${area.x}px`
      box.style.top = `${area.y}px`
      box.style.width = `${area.width}px`
      box.style.height = `${area.height}px`
    }
    layer.classList.toggle("dragging", this.selection.dragging)
    hint.hidden = this.selection.dragging
    hintText.textContent = this.phase === "capturing" ? "Wait for the picture. Press Esc to cancel." : "Drag over the part of the screen with the issue. Press Esc to stop."
  }

  // The pointer events of the button and of the layer stop here. WHY the window in the
  // capture phase: the diagram tools listen on the document and the floating bar stops
  // its events late. The window sees every event first (Q-A 2:10.3 line 1).
  private readonly onPointer = (event: Event): void => {
    const e = event as PointerEvent
    // WHY instanceof: an event can come from the window or another target that is no Node. contains() throws for it.
    const target = e.target
    if (!(target instanceof Node)) return
    if (this.button?.contains(target)) return e.stopPropagation()
    const layer = this.layer
    if (!layer || !layer.contains(target)) return
    e.stopPropagation()
    if (this.hint?.contains(target) && this.pointer === null) return
    if (this.phase !== "selecting") return
    const point = { x: e.clientX, y: e.clientY }
    if (e.type === "pointerdown") {
      if (this.pointer !== null || (e.pointerType === "mouse" && e.button !== 0)) return
      e.preventDefault()
      this.pointer = e.pointerId
      try {
        layer.setPointerCapture(e.pointerId)
      } catch {
        // A pointer that already ended has nothing to capture.
      }
      this.selection.press(point)
      this.render()
      return
    }
    if (e.pointerId !== this.pointer) return
    if (e.type === "pointermove") {
      this.selection.move(point)
      this.render()
    } else if (e.type === "pointerup") {
      this.pointer = null
      const area = this.selection.release(point)
      this.render()
      // A tap or a short drag takes no picture. The tool waits for a new drag.
      if (area) this.capture(area)
    } else {
      this.pointer = null
      this.selection.cancel()
      this.render()
    }
  }

  private readonly onTouch = (event: Event): void => {
    const target = event.target
    if (target instanceof Node && (this.button?.contains(target) || this.layer?.contains(target))) event.stopPropagation()
  }

  private readonly onKey = (event: KeyboardEvent): void => {
    if (event.key !== "Escape" || (this.phase !== "selecting" && this.phase !== "capturing")) return
    event.preventDefault()
    event.stopImmediatePropagation()
    if (this.phase === "selecting" && this.selection.escape() === "dropped") {
      this.pointer = null
      this.render()
      return
    }
    this.stop()
  }

  private capture(area: Area): void {
    this.phase = "capturing"
    this.capturingArea = area
    this.render()
    this.token += 1
    const token = this.token
    // WHY now: the report names the screen as the user saw it, before the editor opens.
    const zoom = Number(document.querySelector<HTMLElement>(".pdf-view")?.dataset["zoom"])
    const facts = {
      screen: screenOf(location.hash),
      window: { width: window.innerWidth, height: window.innerHeight },
      zoom: Number.isFinite(zoom) && zoom > 0 ? zoom : null,
      createdAt: new Date(),
    }
    captureArea(area).then(
      (picture) => {
        if (this.token !== token) return
        this.stop()
        this.edit(picture, facts)
      },
      (failure: unknown) => {
        if (this.token !== token) return
        this.stop()
        const text = failure instanceof Error ? failure.message : String(failure)
        this.context.log(`issue capture failed: ${text}`)
        showIssueToast(`The picture failed: ${text}`)
      },
    )
  }

  private edit(picture: AreaPicture, facts: { screen: string; window: { width: number; height: number }; zoom: number | null; createdAt: Date }): void {
    this.phase = "editing"
    const id = reportId(facts.createdAt)
    this.editor = openIssueEditor({
      picture,
      send: (report) => this.submit(id, facts, report),
      onClose: () => {
        this.editor = null
        this.phase = "idle"
      },
    })
  }

  // Keeps the report on the device, then sends it. The id is the same for each try of one
  // editor, so a second send of the same report gives the stored report (Q-A 2:10.4 line 3).
  private async submit(id: string, facts: { screen: string; window: { width: number; height: number }; zoom: number | null; createdAt: Date }, report: IssueSend): Promise<void> {
    const body: Record<string, unknown> = {
      id,
      comment: report.comment,
      screen: facts.screen,
      device: this.context.device(),
      window: facts.window,
      theme: this.context.theme(),
      zoom: facts.zoom,
      createdAt: facts.createdAt.toISOString(),
      picture: report.picture,
    }
    let sent: boolean
    try {
      sent = (await this.context.queue.add({ id, body })) === "sent"
    } catch (error) {
      // WHY a direct send: the device could not keep the report. A report must not be lost,
      // so the editor stays open with the text unless the hub took the report now.
      this.context.log(`issue store failed: ${error instanceof Error ? error.message : String(error)}`)
      if (!(await this.context.sendNow(body))) throw new Error("The report was not saved and the hub is not reachable. Try again when you are home.")
      sent = true
    }
    showIssueToast(sent ? TOAST_SENT : TOAST_SAVED)
    if (!sent) this.retryTimer = window.setTimeout(() => void this.flush(), retryMs())
  }
}
