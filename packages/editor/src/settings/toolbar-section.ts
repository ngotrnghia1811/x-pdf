import { icon } from "../app/icons"
import { TOOLBAR_BUTTONS, withButton, type ToolbarButtonId } from "../app/toolbar-buttons"
import { defaultToolbarOrder, TOOLBAR_PARTS, type ToolbarOrder } from "../app/toolbar-order"
import { attachToolbarDrag } from "./toolbar-drag"
import { settingsElement as el, type SettingsSection } from "./settings-dialog"
import { floatingSection, type FloatingChoice } from "./floating-section"
import { defaultFloatingPrefs } from "../app/floating-prefs"

export interface ToolbarChoice {
  get(): ReadonlySet<ToolbarButtonId>
  set(hidden: ReadonlySet<ToolbarButtonId>): void
  order(): ToolbarOrder
  setOrder(order: ToolbarOrder): void
  floating: FloatingChoice
}

export function toolbarSection(choice: ToolbarChoice): SettingsSection {
  return {
    id: "toolbar",
    title: "Toolbar",
    render(body) {
      const groups = el("div", "toolbar-order")
      const fill = (): void => {
        groups.replaceChildren()
        const hidden = choice.get()
        const order = choice.order()
        for (const part of TOOLBAR_PARTS) {
          const group = el("section", "toolbar-part-settings")
          group.dataset["toolbarPart"] = part
          const name = part[0]?.toUpperCase() + part.slice(1)
          const rows = el("div", "toolbar-part-rows")
          group.append(el("h4", "toolbar-part-title", name), rows)
          for (const id of order[part]) {
            const info = TOOLBAR_BUTTONS.find((item) => item.id === id)
            if (!info) continue
            const row = el("div", "settings-line toolbar-line")
            row.dataset["line"] = `toolbar-${id}`
            row.dataset["toolbarId"] = id
            const grip = el("button", "toolbar-grip")
            grip.type = "button"
            grip.dataset["toolbarGrip"] = id
            grip.setAttribute("aria-label", `Move ${info.name}`)
            grip.title = "Drag to move. Hold first on an iPad."
            grip.append(icon("move"))
            const label = el("label", "toolbar-check")
            const text = el("span", "toolbar-name")
            text.append(icon(info.icon), document.createTextNode(info.name))
            const box = el("input", "settings-switch")
            box.type = "checkbox"
            box.dataset["button"] = id
            box.checked = !hidden.has(id)
            box.disabled = info.always
            box.setAttribute("aria-label", `Show ${info.name}`)
            if (info.always) label.title = "Always shown, so you can reach Settings."
            box.addEventListener("change", () => choice.set(withButton(choice.get(), id, box.checked)))
            label.append(text, box)
            row.append(grip, label)
            rows.append(row)
          }
          groups.append(group)
        }
      }
      const stop = attachToolbarDrag(groups, choice.order, (order) => { choice.setOrder(order); fill() })
      const reset = el("button", "bar-button", "Reset")
      reset.type = "button"
      reset.dataset["action"] = "toolbar-reset"
      reset.title = "Restore the default order and show every button"
      reset.addEventListener("click", () => { choice.set(new Set()); choice.setOrder(defaultToolbarOrder()); choice.floating.set(defaultFloatingPrefs()); fill(); floating.fill() })
      const actions = el("div", "settings-actions")
      actions.append(reset)
      body.append(el("p", "settings-note", "Drag the arrow grip to arrange the buttons. Hold first on an iPad. Uncheck a button to hide it. Files and Settings stay shown."), groups)
      const floating = floatingSection(body, choice.floating)
      body.append(actions)
      fill()
      return () => { stop(); floating.stop() }
    },
  }
}
