import { icon } from "../app/icons"
import { TOOLBAR_BUTTONS } from "../app/toolbar-buttons"
import type { FloatingPrefs } from "../app/floating-prefs"
import { attachToolbarDrag } from "./toolbar-drag"
import { settingsElement as el } from "./settings-dialog"

export interface FloatingChoice { get(): FloatingPrefs; set(prefs: FloatingPrefs): void }

export function floatingSection(body: HTMLElement, choice: FloatingChoice): { fill(): void; stop(): void } {
  const group = el("section", "toolbar-part-settings")
  group.dataset["floatingSettings"] = "1"
  group.dataset["toolbarPart"] = "left"
  const rows = el("div", "toolbar-part-rows")
  const label = el("label", "settings-line")
  const enabled = el("input", "settings-switch")
  enabled.type = "checkbox"
  enabled.dataset["setting"] = "floating-toolbar"
  enabled.setAttribute("aria-label", "Show the floating toolbar")
  enabled.addEventListener("change", () => choice.set({ ...choice.get(), enabled: enabled.checked }))
  label.append(document.createTextNode("Show the floating toolbar"), enabled)
  group.append(el("h4", "toolbar-part-title", "Floating"), label, rows)
  body.append(group)
  const fill = (): void => {
    const prefs = choice.get()
    enabled.checked = prefs.enabled
    rows.replaceChildren()
    for (const id of prefs.order) {
      const info = TOOLBAR_BUTTONS.find((button) => button.id === id)
      if (!info) continue
      const row = el("div", "settings-line toolbar-line")
      row.dataset["toolbarId"] = id
      const grip = el("button", "toolbar-grip")
      grip.type = "button"
      grip.dataset["toolbarGrip"] = id
      grip.setAttribute("aria-label", `Move floating ${info.name}`)
      grip.append(icon("move"))
      const label = el("label", "toolbar-check")
      const text = el("span", "toolbar-name")
      text.append(icon(info.icon), document.createTextNode(info.name))
      const box = el("input", "settings-switch")
      box.type = "checkbox"
      box.dataset["floatingButton"] = id
      box.checked = prefs.buttons.includes(id)
      box.setAttribute("aria-label", `Show floating ${info.name}`)
      box.addEventListener("change", () => {
        const current = choice.get()
        choice.set({ ...current, buttons: box.checked ? [...current.buttons, id] : current.buttons.filter((other) => other !== id) })
      })
      label.append(text, box)
      row.append(grip, label)
      rows.append(row)
    }
  }
  const stop = attachToolbarDrag(group, () => ({ left: choice.get().order, middle: [], right: [] }), (order) => { choice.set({ ...choice.get(), order: order.left }); fill() })
  fill()
  return { fill, stop }
}
