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
