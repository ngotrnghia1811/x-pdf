import type { FolderLink } from "../folder/folder-link"
import type { HostConfig, HostState, XPdfHost } from "../host/host-api"
import type { SyncStatus } from "../sync/sync-status"
import { settingsElement as el, settingsLine, type SettingsSection } from "./settings-dialog"

// The sections of this unit: Folder (Macs only) and Sync (all devices).

export interface SectionContext {
  status: SyncStatus
  // Null in a browser.
  mac: { host: XPdfHost; config: HostConfig; state(): HostState; onState(listener: () => void): () => void; folder: FolderLink } | null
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
  const sections: SettingsSection[] = []
  const mac = context.mac
  if (mac) sections.push(folderSection(mac))
  sections.push(syncSection(context))
  return sections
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
      }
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
      body.append(
        settingsLine("PDF folder", path, "folder-path"),
        settingsLine("State", state, "folder-state"),
        actions,
        el("p", "settings-note", "Each group is a folder. Each PDF is a file with its name. A change in Finder shows in x-pdf on every device."),
      )
      fill()
      const stopState = mac.onState(fill)
      const stopLink = mac.folder.onChange(fill)
      return () => {
        stopState()
        stopLink()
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
      }
      toggle.addEventListener("change", () => change({ runHub: toggle.checked }))
      body.append(label, settingsLine("Hub", hubState, "hub-state"), addressLine, problem)
      fill()
      const stop = mac.onState(fill)
      return () => {
        stop()
        status.stop()
      }
    },
  }
}
