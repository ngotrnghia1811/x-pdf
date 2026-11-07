import type { TemplateKind } from "../pages/page-model"

// Small dialogs in the page for a name and for a yes or no.
// WHY not prompt() and confirm(): the Mac app (Electron) has no prompt(), and
// one look on every device is simpler.

function build(text: string, okLabel: string, danger: boolean): { dialog: HTMLDialogElement; form: HTMLFormElement } {
  const dialog = document.createElement("dialog")
  dialog.className = "ask-dialog"
  const form = document.createElement("form")
  form.method = "dialog"
  const label = document.createElement("p")
  label.className = "ask-text"
  label.textContent = text
  const buttons = document.createElement("div")
  buttons.className = "ask-buttons"
  const cancel = document.createElement("button")
  cancel.type = "button"
  cancel.className = "bar-button"
  cancel.dataset["action"] = "cancel"
  cancel.textContent = "Cancel"
  cancel.addEventListener("click", () => dialog.close(""))
  const ok = document.createElement("button")
  ok.type = "submit"
  ok.className = danger ? "bar-button danger" : "bar-button primary"
  ok.dataset["action"] = "ok"
  ok.value = "ok"
  ok.textContent = okLabel
  buttons.append(cancel, ok)
  form.append(label, buttons)
  dialog.append(form)
  return { dialog, form }
}

function show(dialog: HTMLDialogElement): Promise<string> {
  document.body.append(dialog)
  dialog.showModal()
  return new Promise((resolve) => {
    dialog.addEventListener("close", () => {
      dialog.remove()
      resolve(dialog.returnValue)
    })
  })
}

// The name that the user typed, or null after Cancel or Esc.
export async function askName(text: string, current = ""): Promise<string | null> {
  const { dialog, form } = build(text, "OK", false)
  const input = document.createElement("input")
  input.className = "ask-input"
  input.type = "text"
  input.value = current
  input.autocomplete = "off"
  form.insertBefore(input, form.lastElementChild)
  const answer = show(dialog)
  input.select()
  return (await answer) === "ok" ? input.value : null
}

export async function askYes(text: string, okLabel: string): Promise<boolean> {
  const { dialog } = build(text, okLabel, true)
  return (await show(dialog)) === "ok"
}

// A question with a safe answer, for example "Share".
export async function askOk(text: string, okLabel: string): Promise<boolean> {
  const { dialog } = build(text, okLabel, false)
  return (await show(dialog)) === "ok"
}

export interface NewNotebook {
  name: string
  kind: TemplateKind
}

const NOTEBOOK_KINDS: { kind: TemplateKind; label: string }[] = [
  { kind: "lined", label: "Lined" },
  { kind: "grid", label: "Grid" },
  { kind: "blank", label: "Blank" },
]

// The name and the page kind of a new notebook (Q-A 12.5 line 6), or null
// after Cancel or Esc.
export async function askNotebook(current = "Notebook"): Promise<NewNotebook | null> {
  const { dialog, form } = build("Name of the new notebook", "Create", false)
  dialog.classList.add("notebook-dialog")
  const input = document.createElement("input")
  input.className = "ask-input"
  input.type = "text"
  input.value = current
  input.autocomplete = "off"
  input.setAttribute("aria-label", "Name of the notebook")
  const kinds = document.createElement("div")
  kinds.className = "ask-kinds"
  kinds.setAttribute("role", "radiogroup")
  kinds.setAttribute("aria-label", "Page kind")
  for (const { kind, label } of NOTEBOOK_KINDS) {
    const choice = document.createElement("label")
    choice.className = "ask-kind"
    const radio = document.createElement("input")
    radio.type = "radio"
    radio.name = "notebook-kind"
    radio.value = kind
    radio.dataset["kind"] = kind
    radio.checked = kind === "lined"
    choice.append(radio, document.createTextNode(label))
    kinds.append(choice)
  }
  form.insertBefore(input, form.lastElementChild)
  form.insertBefore(kinds, form.lastElementChild)
  const answer = show(dialog)
  input.select()
  if ((await answer) !== "ok") return null
  const picked = form.querySelector<HTMLInputElement>('input[name="notebook-kind"]:checked')
  return { name: input.value, kind: (picked?.value as TemplateKind | undefined) ?? "lined" }
}
