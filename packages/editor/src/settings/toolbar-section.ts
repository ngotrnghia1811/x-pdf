import { icon } from "../app/icons"
import { TOOLBAR_BUTTONS, withButton, type ToolbarButtonId } from "../app/toolbar-buttons"
import { settingsElement as el, type SettingsSection } from "./settings-dialog"

// Settings, Toolbar (Q-A 13.4 line 3): one check box for each button of the
// toolbar. A button without a check does not show. Files and the cog always
// show, so the user can reach Settings. Each device keeps its own list.

export interface ToolbarChoice {
  get(): ReadonlySet<ToolbarButtonId>
  set(hidden: ReadonlySet<ToolbarButtonId>): void
}

const ALWAYS_NOTE = "Always shown, so you can reach Settings."

export function toolbarSection(choice: ToolbarChoice): SettingsSection {
  return {
    id: "toolbar",
    title: "Toolbar",
    render(body) {
      const boxes = new Map<ToolbarButtonId, HTMLInputElement>()
      for (const info of TOOLBAR_BUTTONS) {
        const row = el("label", "settings-line toolbar-line")
        row.dataset["line"] = `toolbar-${info.id}`
        row.dataset["words"] = "toolbar button show hide"
        const name = el("span", "settings-label toolbar-name")
        name.append(icon(info.icon), document.createTextNode(info.name))
        const box = el("input", "settings-switch")
        box.type = "checkbox"
        box.dataset["button"] = info.id
        boxes.set(info.id, box)
        if (info.always) {
          box.checked = true
          box.disabled = true
          row.append(name, el("span", "settings-note", ALWAYS_NOTE), box)
        } else {
          box.addEventListener("change", () => choice.set(withButton(choice.get(), info.id, box.checked)))
          row.append(name, box)
        }
        body.append(row)
      }
      const fill = (): void => {
        const hidden = choice.get()
        for (const [id, box] of boxes) box.checked = !hidden.has(id)
      }
      const reset = el("button", "bar-button", "Reset")
      reset.type = "button"
      reset.dataset["action"] = "toolbar-reset"
      reset.title = "Show every button again"
      reset.addEventListener("click", () => {
        choice.set(new Set())
        fill()
      })
      const actions = el("div", "settings-actions")
      actions.append(reset)
      body.append(el("p", "settings-note", "Choose the buttons that show on the toolbar of this device. The keyboard shortcuts keep working."), actions)
      fill()
      return () => undefined
    },
  }
}
