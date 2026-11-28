import type { FigureLink } from "../figures/figure-link"
import type { FolderLink } from "../folder/folder-link"
import type { HostConfig, HostState, XPdfHost } from "../host/host-api"
import type { StorageFacts } from "../storage/storage-facts"
import type { SyncStatus } from "../sync/sync-status"
import { THEME_CHOICES, parseTheme, type ThemeChoice } from "../app/themes"
import { issuesSection, type IssuePanel } from "../issues/issues-section"
import { UI_SCALE_MAX, UI_SCALE_MIN, UI_SCALE_STEP, clampUiScale, uiScaleText } from "../app/ui-scale"
import { settingsElement as el, settingsLine, type SettingsSection } from "./settings-dialog"
import { toolbarSection, type ToolbarChoice } from "./toolbar-section"

// The sections of Settings: Display, Toolbar, Folder (Macs only), Sync,
// Storage, Visual issues and About (Q-A 7.4 line 4, Q-A 13.4, Q-A 2:10.3 line 6).
// Each device keeps its own settings.

export interface SectionContext {
  status: SyncStatus
  uiScale: { get(): number; set(scale: number): void }
  theme: { get(): ThemeChoice; set(choice: ThemeChoice): void }
  // The "Scribble to erase" switch (Q-A 24.3 line 7).
  scribble: { get(): boolean; set(on: boolean): void }
  toolbar: ToolbarChoice
  // The list of visual issue reports (unit 4.11, Q-A 2:10.3 line 6).
  issues: IssuePanel
  storage(): Promise<StorageFacts>
  // The fingerprints of the app files that the service worker keeps, or null
  // when this page has no service worker (the Mac app).
  buildIds(): Promise<string[] | null>
  // Null in a browser.
  // `figures` is the link to the figure folder (unit 4.14). It is null when the host cannot scan one.
  mac: { host: XPdfHost; config: HostConfig; state(): HostState; onState(listener: () => void): () => void; folder: FolderLink; figures: FigureLink | null } | null
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function button(label: string, action: string, run: () => void): HTMLButtonElement {
  const node = el("button", "bar-button", label)
  node.type = "button"
  node.dataset["action"] = action
  node.addEventListener("click", run)
  return node
}

function hostOf(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}

export function settingsSections(context: SectionContext): SettingsSection[] {
  const sections: SettingsSection[] = [displaySection(context), toolbarSection(context.toolbar)]
  const mac = context.mac
  if (mac) sections.push(folderSection(mac))
  sections.push(syncSection(context), storageSection(context), issuesSection(context.issues), aboutSection(context))
  return sections
}

function displaySection(context: SectionContext): SettingsSection {
  return {
    id: "display",
    title: "Display",
    render(body) {
      const value = el("span", "scale-value")
      value.dataset["line"] = "ui-scale"
      const down = button("−", "ui-scale-down", () => change(-1))
      const up = button("+", "ui-scale-up", () => change(1))
      down.setAttribute("aria-label", "Smaller")
      up.setAttribute("aria-label", "Larger")
      const reset = button("Reset", "ui-scale-reset", () => set(1))
      reset.title = "Back to 100%"
      const fill = (): void => {
        const scale = context.uiScale.get()
        value.textContent = uiScaleText(scale)
        down.disabled = scale <= UI_SCALE_MIN + 1e-6
        up.disabled = scale >= UI_SCALE_MAX - 1e-6
      }
      const set = (scale: number): void => {
        context.uiScale.set(clampUiScale(scale))
        fill()
      }
      const change = (delta: number): void => set(context.uiScale.get() + delta * UI_SCALE_STEP)
      const control = el("span", "scale-control")
      control.append(down, value, up, reset)
      const line = settingsLine("UI scale", control, "ui-scale-line")
      line.dataset["words"] = "size zoom text larger smaller"
      // The theme (Q-A 13.4 line 5): the colors of the app frame, never of a PDF.
      const choose = el("select", "settings-select")
      choose.dataset["setting"] = "theme"
      choose.setAttribute("aria-label", "Theme")
      for (const choice of THEME_CHOICES) {
        const option = el("option", "", choice.label)
        option.value = choice.value
        choose.append(option)
      }
      choose.value = context.theme.get()
      choose.addEventListener("change", () => context.theme.set(parseTheme(choose.value)))
      const themeLine = settingsLine("Theme", choose, "theme-line")
      themeLine.dataset["words"] = "color dark light mode appearance sepia solarized nord"
      // Scribble to erase (Q-A 24.3 line 7): on by default. WHY a switch: the
      // user can turn it off if it ever erases shading or hatching. It sits in
      // Display because a new section would change the tab list of the checks.
      const scribble = el("input", "settings-switch")
      scribble.type = "checkbox"
      scribble.dataset["setting"] = "scribbleErase"
      scribble.checked = context.scribble.get()
      scribble.addEventListener("change", () => context.scribble.set(scribble.checked))
      const scribbleLine = el("label", "settings-line")
      scribbleLine.dataset["line"] = "scribble-erase"
      scribbleLine.dataset["words"] = "scribble scratch erase delete pen ink zigzag"
      scribbleLine.append(el("span", "settings-label", "Scribble to erase"), scribble)
      const scribbleNote = el("p", "settings-note", "Scribble over your ink with the pen to delete it.")
      scribbleNote.dataset["words"] = "scribble scratch erase delete pen ink zigzag"
      body.append(
        themeLine,
        el("p", "settings-note", "System follows the light or dark mode of this device. A theme colors the app, never the PDF pages or the ink."),
        line,
        el("p", "settings-note", "The size of the buttons, the list, the menus and the text. The zoom of a PDF stays as it is."),
        scribbleLine,
        scribbleNote,
      )
      fill()
      return () => undefined
    },
  }
}

function storageSection(context: SectionContext): SettingsSection {
  return {
    id: "storage",
    title: "Storage",
    render(body) {
      const kept = el("span", "settings-value", "...")
      const used = el("span", "settings-value", "...")
      const free = el("span", "settings-value", "...")
      let live = true
      void context.storage().then((facts) => {
        if (!live) return
        kept.textContent = facts.kept
        used.textContent = facts.used ?? "Unknown"
        free.textContent = facts.free ?? "Unknown"
      })
      const keptLine = settingsLine("Storage kept", kept, "storage-kept")
      keptLine.dataset["words"] = "persist"
      body.append(
        keptLine,
        settingsLine("Used", used, "storage-used"),
        settingsLine("Free", free, "storage-free"),
        el("p", "settings-note", "This device keeps a full copy of each PDF and its ink, so it works with no hub."),
      )
      return () => (live = false)
    },
  }
}

function aboutSection(context: SectionContext): SettingsSection {
  return {
    id: "about",
    title: "About",
    render(body) {
      const build = el("span", "settings-value", "...")
      let live = true
      void context.buildIds().then((ids) => {
        if (!live) return
        build.textContent = ids === null ? "None. The Mac app keeps its files on its disk." : ids.length === 0 ? "Not ready yet" : ids.join(", ")
      })
      const buildLine = settingsLine("Service worker build", build, "about-build")
      buildLine.dataset["words"] = "offline app files"
      body.append(settingsLine("Version", __X_PDF_VERSION__, "about-version"), settingsLine("Commit", __X_PDF_COMMIT__, "about-commit"), buildLine)
      return () => (live = false)
    },
  }
}

function folderSection(mac: NonNullable<SectionContext["mac"]>): SettingsSection {
  return {
    id: "folder",
    title: "Folder",
    render(body) {
      const path = el("span", "settings-value")
      const state = el("span", "settings-value")
      const fill = (): void => {
        path.textContent = mac.state().settings.folderPath
        const link = mac.folder.state
        state.textContent = link.error ?? "Linked"
        state.classList.toggle("error", link.error !== null)
        keep.checked = mac.state().settings.keepInkCopies
        const figureRoot = mac.state().settings.figureFolder
        figurePath.textContent = figureRoot === "" ? "None" : figureRoot
        const figureError = mac.figures?.state.error ?? null
        figureState.textContent = figureRoot === "" ? "Off" : figureError ?? "Linked"
        figureState.classList.toggle("error", figureRoot !== "" && figureError !== null)
        clearFigures.hidden = figureRoot === ""
      }
      // The figure folder (unit 4.14, Q-A 2:16.2): PNG pictures to draw on. For this Mac only, off by default.
      const figurePath = el("span", "settings-value")
      const figureState = el("span", "settings-value")
      const chooseFigures = button("Change...", "change-figure-folder", () => {
        void mac.host
          .chooseFigureFolder?.()
          .then((chosen) => (chosen === null || chosen === undefined ? null : mac.host.setSettings({ figureFolder: chosen })))
          .catch((error: unknown) => (figureState.textContent = `The figure folder did not change: ${errorText(error)}`))
      })
      const clearFigures = button("Clear", "clear-figure-folder", () => {
        mac.host.setSettings({ figureFolder: "" }).catch((error: unknown) => (figureState.textContent = `The figure folder did not change: ${errorText(error)}`))
      })
      const figureActions = el("div", "settings-actions")
      figureActions.append(chooseFigures, clearFigures)
      const figureLines = [
        settingsLine("Figure folder", figurePath, "figure-folder-path"),
        settingsLine("Figure state", figureState, "figure-folder-state"),
        figureActions,
        el(
          "p",
          "settings-note",
          'Each PNG in this folder and its folders shows in the Figures part of the list on every device. When you draw, x-pdf writes a file "name (ink).png" next to the PNG about 5 seconds later. It never changes the PNG. This setting is for this Mac only.',
        ),
      ]
      for (const line of figureLines) line.dataset["words"] = "figure png picture image draw x-editor blog"
      const change = button("Change...", "change-folder", () => {
        void mac.host
          .chooseFolder()
          .then((chosen) => (chosen === null ? null : mac.host.setSettings({ folderPath: chosen })))
          .catch((error: unknown) => (state.textContent = `The folder did not change: ${errorText(error)}`))
      })
      const show = button("Show in Finder", "show-folder", () => {
        mac.host.showInFinder("").catch((error: unknown) => (state.textContent = `Finder did not open the folder: ${errorText(error)}`))
      })
      const actions = el("div", "settings-actions")
      actions.append(change, show)
      // Keep ink copies (Q-A 12.5 line 5): off by default, for this Mac only.
      const keep = el("input", "settings-switch")
      keep.type = "checkbox"
      keep.dataset["setting"] = "keepInkCopies"
      const keepLine = el("label", "settings-line")
      keepLine.dataset["line"] = "keep-ink-copies"
      keepLine.dataset["words"] = "export pdf copy ink"
      keepLine.append(el("span", "settings-label", "Keep ink copies"), keep)
      keep.addEventListener("change", () => {
        mac.host.setSettings({ keepInkCopies: keep.checked }).catch((error: unknown) => {
          keep.checked = !keep.checked
          state.textContent = `The setting did not change: ${errorText(error)}`
        })
      })
      body.append(
        settingsLine("PDF folder", path, "folder-path"),
        settingsLine("State", state, "folder-state"),
        actions,
        el("p", "settings-note", "Each group is a folder. Each PDF is a file with its name. A change in Finder shows in x-pdf on every device."),
        keepLine,
        el("p", "settings-note", 'When this is on, x-pdf keeps a file "name (ink).pdf" next to each PDF that has ink or page changes. It writes the file about 5 seconds after the last change. When you turn it off, the files stay.'),
      )
      if (mac.figures) body.append(...figureLines)
      fill()
      const stopState = mac.onState(fill)
      const stopLink = mac.folder.onChange(fill)
      const stopFigures = mac.figures?.onChange(fill)
      return () => {
        stopState()
        stopLink()
        stopFigures?.()
      }
    },
  }
}

function syncSection(context: SectionContext): SettingsSection {
  return {
    id: "sync",
    title: "Sync",
    render(body) {
      const status = context.status.element()
      body.append(settingsLine("State", status.element, "sync-state"))
      const mac = context.mac
      if (!mac) {
        body.append(settingsLine("Hub address", location.host, "hub-address"))
        return status.stop
      }
      body.append(settingsLine("Hub address", hostOf(mac.config.hubHttp), "hub-address"))
      const ipad = el("span", "settings-value")
      const ipadLine = settingsLine("Address for the iPads", ipad, "ipad-address")
      ipadLine.dataset["words"] = "ipad safari home screen"
      const toggle = el("input", "settings-switch")
      toggle.type = "checkbox"
      toggle.dataset["setting"] = "runHub"
      const label = el("label", "settings-line")
      label.append(el("span", "settings-label", "Run the hub on this Mac"), toggle)
      const hubState = el("span", "settings-value")
      const address = el("input", "ask-input")
      address.type = "text"
      address.dataset["setting"] = "hubAddress"
      const problem = el("p", "settings-note error")
      problem.dataset["line"] = "sync-problem"
      problem.hidden = true
      const change = (value: Parameters<XPdfHost["setSettings"]>[0]): void => {
        problem.hidden = true
        mac.host.setSettings(value).catch((error: unknown) => {
          problem.textContent = `The setting did not change: ${errorText(error)}`
          problem.hidden = false
        })
      }
      const save = button("Save", "save-hub-address", () => change({ hubAddress: address.value.trim() }))
      const addressLine = el("div", "settings-line")
      addressLine.append(el("span", "settings-label", "Hub on another Mac"), address, save)
      const fill = (): void => {
        const { settings, hub } = mac.state()
        toggle.checked = settings.runHub
        hubState.textContent = hub.error ?? (hub.running ? "Running on this Mac" : "Off")
        hubState.classList.toggle("error", hub.error !== null)
        if (document.activeElement !== address) address.value = settings.hubAddress
        addressLine.hidden = settings.runHub
        ipad.textContent = hub.ipadAddress ?? ""
        ipadLine.hidden = hub.ipadAddress === null
      }
      toggle.addEventListener("change", () => change({ runHub: toggle.checked }))
      body.append(label, settingsLine("Hub", hubState, "hub-state"), ipadLine, addressLine, problem)
      fill()
      const stop = mac.onState(fill)
      return () => {
        stop()
        status.stop()
      }
    },
  }
}
