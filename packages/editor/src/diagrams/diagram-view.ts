import { makeBuildBadge, watchBuildBadge } from "../app/build-badge"
import { clientLog } from "../app/client-log-setup"
import { testHooks } from "../app/test-hooks"
import { FingerTaps, MULTI_TAP_GAP_MS } from "../input/finger-taps"
import { el } from "../list/row-parts"
import type { FloatingPrefs } from "../app/floating-prefs"
import type { PinStore } from "../app/pins"
import type { ToolPrefs } from "../app/prefs"
import type { ToolbarButtonId } from "../app/toolbar-buttons"
import type { ToolbarOrder } from "../app/toolbar-order"
import { DiagramBars } from "./diagram-bars"
import type { DiagramEntry } from "./diagram-model"
import type { DiagramSync } from "./diagram-sync"
import type { DiagramEditor } from "./excalidraw-mount"
import type { Draft } from "./save-state"

// One diagram on the full screen (unit 4.8, Q-A 2:1.5).
//
// - The editor is Excalidraw. Its chunk loads here with import(), so the list
//   and the PDF view never load React.
// - Each change goes to the draft on this device a short time later, so a
//   crash loses nothing (line 2).
// - Save, Back, a switch to another screen, and hiding the page save the edit.
// - A version from another source loads at once when there is no edit. With an
//   edit, the clash bar offers "Keep mine" and "Load the new version" (line 4).

const EDIT_DELAY_MS = 400

export interface DiagramViewOptions {
  key: string
  sync: DiagramSync
  theme: () => "light" | "dark"
  onBack: () => void
  message: (text: string) => void
  // The x-pdf toolbar (unit 4.9). The same values as the PDF view gets.
  tools: ToolPrefs
  hiddenButtons: ReadonlySet<ToolbarButtonId>
  toolbarOrder: ToolbarOrder
  pins: PinStore
  status: { element: HTMLElement; stop(): void }
  settingsButton: HTMLButtonElement
  scribbleErase: () => boolean
}

function stateText(draft: Draft | null, entry: DiagramEntry | null, online: boolean): string {
  if (!entry) return ""
  if (!draft) return `Version ${entry.version}`
  if (draft.stage === "editing") return "Unsaved edit"
  if (draft.stage === "queued") return online ? "Saving..." : "Not saved yet. This device saves when it reaches the hub."
  if (draft.stage === "sent") return draft.waiting ? `Not saved yet. ${draft.reason}` : `Not saved yet. Waiting for ${entry.mac} to save it.`
  if (draft.stage === "clash") return "This diagram changed on another screen."
  return `Not saved: ${draft.reason}`
}

export class DiagramView {
  readonly element: HTMLElement
  private readonly title: HTMLElement
  private readonly status: HTMLElement
  private readonly saveButton: HTMLButtonElement
  private readonly clash: HTMLElement
  private readonly stage: HTMLElement
  private readonly taps: FingerTaps
  private readonly bars: DiagramBars
  private editor: DiagramEditor | null = null
  private editTimer = 0
  private tapTimer = 0
  // The SHA-256 of the scene that the canvas shows, and its version.
  private loadedSha = ""
  private loadedVersion = 0
  private baseline = ""
  private loading = false
  private destroyed = false
  private readonly stops: (() => void)[] = []

  constructor(private readonly options: DiagramViewOptions) {
    const root = el("section", "diagram-view")
    const bar = el("header", "diagram-bar")
    const back = el("button", "bar-button", "Back")
    back.type = "button"
    back.dataset["action"] = "diagram-back"
    back.addEventListener("click", () => options.onBack())
    this.title = el("h2", "diagram-title")
    this.status = el("span", "diagram-status")
    this.status.setAttribute("role", "status")
    this.saveButton = el("button", "bar-button primary", "Save")
    this.saveButton.type = "button"
    this.saveButton.dataset["action"] = "diagram-save"
    this.saveButton.addEventListener("click", () => void this.saveNow())
    // WHY at the right end: the iPad user must see which build runs (Q-A 2:12.1, Q-A 2:14.3).
    const badge = makeBuildBadge()
    bar.append(back, this.title, this.status, this.saveButton, badge)
    watchBuildBadge(badge, bar)

    this.clash = el("div", "diagram-clash")
    this.clash.hidden = true
    this.clash.setAttribute("role", "alert")
    const clashText = el("span", "diagram-clash-text", "This diagram changed while you edited it.")
    const keep = el("button", "bar-button", "Keep mine")
    keep.type = "button"
    keep.dataset["action"] = "diagram-keep-mine"
    keep.addEventListener("click", () => void this.keepMine())
    const load = el("button", "bar-button", "Load the new version")
    load.type = "button"
    load.dataset["action"] = "diagram-load-new"
    load.addEventListener("click", () => void this.loadNew())
    this.clash.append(clashText, keep, load)

    this.stage = el("div", "diagram-editor")
    this.bars = new DiagramBars({
      tools: options.tools,
      hiddenButtons: options.hiddenButtons,
      toolbarOrder: options.toolbarOrder,
      pins: options.pins,
      status: options.status,
      settingsButton: options.settingsButton,
      scribbleErase: options.scribbleErase,
      stage: this.stage,
      back: () => options.onBack(),
      undo: () => this.undo(),
      redo: () => this.redo(),
      handChanged: () => this.editor?.handChanged(),
    })
    // WHY the x-pdf bar under the diagram bar: Back and Save stay in the top bar,
    // and the Excalidraw bar lies in the stage below both (Q-A 2:4.3 line 3).
    root.append(bar, this.bars.toolbar.element, this.clash, this.stage, this.bars.floating.element)
    this.element = root

    // Two fingers tap twice for undo, three fingers for redo (Q-A 23.2).
    this.taps = new FingerTaps((action) => {
      if (action === "undo") this.undo()
      else this.redo()
      return true
    }, (run) => clientLog.add("finger-taps", `diagram fingers ${run.fingers}, taps ${run.taps}, action ${run.action}`))
    this.listenTaps(root)

    this.stops.push(options.sync.onChange(() => this.refresh()))
    const hide = (): void => {
      if (document.visibilityState === "hidden") void this.leave()
    }
    document.addEventListener("visibilitychange", hide)
    window.addEventListener("pagehide", hide)
    this.stops.push(() => document.removeEventListener("visibilitychange", hide), () => window.removeEventListener("pagehide", hide))
  }

  private listenTaps(root: HTMLElement): void {
    // WHY capture and no preventDefault: Excalidraw must still see the touches.
    const touch = (event: Event): PointerEvent | null => {
      const pointer = event as PointerEvent
      return pointer.pointerType === "touch" ? pointer : null
    }
    root.addEventListener("pointerdown", (event) => {
      const e = touch(event)
      if (e) this.taps.pointerDown(e.pointerId, e.clientX, e.clientY, e.timeStamp)
    }, true)
    root.addEventListener("pointermove", (event) => {
      const e = touch(event)
      if (e) this.taps.pointerMove(e.pointerId, e.clientX, e.clientY)
    }, true)
    root.addEventListener("pointerup", (event) => {
      const e = touch(event)
      if (!e) return
      this.taps.pointerUp(e.pointerId, e.timeStamp)
      window.clearTimeout(this.tapTimer)
      this.tapTimer = window.setTimeout(() => this.taps.flush(), MULTI_TAP_GAP_MS + 1)
    }, true)
    root.addEventListener("pointercancel", (event) => {
      const e = touch(event)
      if (e) this.taps.pointerCancel(e.pointerId)
    }, true)
  }

  async start(): Promise<void> {
    const { key, sync } = this.options
    const entry = sync.entry(key)
    this.title.textContent = entry?.title ?? "Diagram"
    this.element.dataset["key"] = key
    if (!entry) return this.showNote("This diagram is not in the list.")
    if (!entry.drawn) return this.showNote("Not drawn yet. Open it once in the Diagrams tab.")
    const draft = sync.draft(key)
    // WHY the draft first: it holds the edit that this device did not save yet.
    const text = draft ? draft.scene : await sync.sceneText(entry.sha)
    if (this.destroyed) return
    if (text === null) {
      this.showNote("This diagram is not on this device yet. It downloads when this device reaches the hub on the home Wi-Fi.")
      return
    }
    this.stage.replaceChildren()
    const { mountDiagram } = await import("./excalidraw-mount")
    if (this.destroyed) return
    this.editor = await mountDiagram(this.stage, { scene: text, theme: this.options.theme(), onChange: () => this.changed(), hand: this.bars })
    if (this.destroyed) {
      this.editor.destroy()
      return
    }
    if (testHooks().diagramProbe) (globalThis as { __xPdfDiagram?: DiagramEditor }).__xPdfDiagram = this.editor
    this.baseline = this.editor.signature()
    this.loadedSha = draft ? "" : entry.sha
    this.loadedVersion = draft ? draft.base : entry.version
    this.element.dataset["ready"] = "1"
    this.refresh()
  }

  private showNote(text: string): void {
    this.stage.replaceChildren(el("p", "diagram-note", text))
    this.saveButton.disabled = true
    this.element.dataset["ready"] = "note"
  }

  setTheme(theme: "light" | "dark"): void {
    this.editor?.setTheme(theme)
  }

  // The hooks of Settings, Toolbar (the same ones as the PDF view has).
  setHiddenButtons(hidden: ReadonlySet<ToolbarButtonId>): void {
    this.bars.setHiddenButtons(hidden)
  }

  setToolbarOrder(order: ToolbarOrder): void {
    this.bars.setToolbarOrder(order)
  }

  setFloating(prefs: FloatingPrefs): void {
    this.bars.setFloating(prefs)
  }

  undo(): void {
    this.editor?.undo()
  }

  redo(): void {
    this.editor?.redo()
  }

  // ---- Edits and saves ----------------------------------------------------

  private changed(): void {
    window.clearTimeout(this.editTimer)
    this.editTimer = window.setTimeout(() => void this.recordEdit(), EDIT_DELAY_MS)
  }

  // Moves a change of the canvas into the draft on this device.
  private async recordEdit(): Promise<void> {
    window.clearTimeout(this.editTimer)
    const editor = this.editor
    if (!editor || this.destroyed) return
    const signature = editor.signature()
    if (signature === this.baseline) return
    this.baseline = signature
    const draft = this.options.sync.draft(this.options.key)
    // A clash keeps the scene of the draft: Keep mine saves what the canvas shows.
    await this.options.sync.edit(this.options.key, draft ? draft.base : this.loadedVersion, editor.sceneText())
  }

  private async saveNow(): Promise<void> {
    await this.recordEdit()
    const reply = await this.queueSave()
    if (!reply.ok) this.options.message(reply.message)
  }

  private async queueSave(): Promise<{ ok: true } | { ok: false; message: string }> {
    const { key, sync } = this.options
    const draft = sync.draft(key)
    if (!draft || !this.editor) return { ok: true }
    if (draft.stage === "queued" || (draft.stage === "sent" && !draft.later)) return { ok: true }
    const reply = await sync.save(key, await this.editor.picture())
    if (reply.ok && reply.sha !== "") this.loadedSha = reply.sha
    return reply.ok ? { ok: true } : reply
  }

  // WHY: the save on leave must never leave an edit behind (Q-A 2:1.5 line 2).
  async leave(): Promise<void> {
    await this.recordEdit()
    const draft = this.options.sync.draft(this.options.key)
    if (draft && (draft.stage === "editing" || (draft.stage === "sent" && draft.later) || (draft.stage === "queued" && draft.later))) {
      const reply = await this.queueSave()
      if (!reply.ok) this.options.message(reply.message)
    }
    await this.options.sync.flush()
  }

  private async keepMine(): Promise<void> {
    await this.recordEdit()
    const { key, sync } = this.options
    const reply = await sync.keepMine(key, (await this.editor?.picture()) ?? null)
    if (!reply.ok) this.options.message(reply.message)
    else if (reply.sha !== "") this.loadedSha = reply.sha
  }

  private async loadNew(): Promise<void> {
    window.clearTimeout(this.editTimer)
    await this.options.sync.discard(this.options.key)
    this.baseline = this.editor?.signature() ?? ""
    this.loadedSha = ""
    this.refresh()
  }

  // ---- The room changed ---------------------------------------------------

  private refresh(): void {
    const { key, sync } = this.options
    const entry = sync.entry(key)
    const draft = sync.draft(key)
    this.status.textContent = stateText(draft, entry, sync.online)
    this.clash.hidden = draft?.stage !== "clash"
    this.element.dataset["stage"] = draft?.stage ?? "none"
    this.element.dataset["version"] = String(entry?.version ?? 0)
    this.saveButton.disabled = !this.editor || !draft || draft.stage === "clash" || draft.stage === "queued" || (draft.stage === "sent" && !draft.later)
    if (entry) this.title.textContent = entry.title
    if (draft || !entry || !this.editor || this.loading) return
    if (entry.sha === this.loadedSha) {
      this.loadedVersion = entry.version
      return
    }
    if (entry.drawn) void this.reload(entry)
  }

  // A new version arrived and this screen has no edit: show it at once.
  private async reload(entry: DiagramEntry): Promise<void> {
    this.loading = true
    try {
      const text = await this.options.sync.sceneText(entry.sha)
      const editor = this.editor
      if (text === null || !editor || this.destroyed || this.options.sync.draft(this.options.key)) return
      editor.load(text)
      this.baseline = editor.signature()
      this.loadedSha = entry.sha
      this.loadedVersion = entry.version
    } finally {
      this.loading = false
    }
    this.refresh()
  }

  async destroy(): Promise<void> {
    if (this.destroyed) return
    await this.leave().catch(() => undefined)
    this.destroyed = true
    window.clearTimeout(this.editTimer)
    window.clearTimeout(this.tapTimer)
    for (const stop of this.stops.splice(0)) stop()
    this.editor?.destroy()
    this.editor = null
    this.bars.destroy()
  }
}
