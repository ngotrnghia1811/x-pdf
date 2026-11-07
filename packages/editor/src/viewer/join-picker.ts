import { hasWords, queryWords } from "../app/fold-text"

// The dialog "Add pages from another PDF" (Q-A 10.2). It lists the PDFs of the
// library with the name search of the file list.

export interface JoinCandidate {
  id: string
  name: string
  sha256: string
  pageCount: number
  // The bytes of the PDF are on this device. Without them the PDF cannot join.
  onDevice: boolean
}

// The PDFs whose name has every word of the query. Pure code.
export function filterCandidates(candidates: readonly JoinCandidate[], query: string): JoinCandidate[] {
  const words = queryWords(query)
  return words.length === 0 ? [...candidates] : candidates.filter((candidate) => hasWords(candidate.name, words))
}

// The PDF that the user picked, or null after Cancel or Esc.
export function pickPdf(candidates: readonly JoinCandidate[]): Promise<JoinCandidate | null> {
  const dialog = document.createElement("dialog")
  dialog.className = "ask-dialog join-dialog"
  const form = document.createElement("form")
  form.method = "dialog"
  const title = document.createElement("p")
  title.className = "ask-text"
  title.textContent = "Add pages from another PDF"
  const search = document.createElement("input")
  search.className = "ask-input join-search"
  search.type = "search"
  search.placeholder = "Search by name"
  search.autocomplete = "off"
  const list = document.createElement("div")
  list.className = "join-list"
  const buttons = document.createElement("div")
  buttons.className = "ask-buttons"
  const cancel = document.createElement("button")
  cancel.type = "button"
  cancel.className = "bar-button"
  cancel.dataset["action"] = "cancel"
  cancel.textContent = "Cancel"
  buttons.append(cancel)
  form.append(title, search, list, buttons)
  dialog.append(form)

  let chosen: JoinCandidate | null = null
  const render = (): void => {
    list.replaceChildren()
    const shown = filterCandidates(candidates, search.value)
    if (shown.length === 0) {
      const none = document.createElement("p")
      none.className = "join-none"
      none.textContent = candidates.length === 0 ? "The library has no other PDF." : "No PDF has this name."
      list.append(none)
      return
    }
    for (const candidate of shown) {
      const row = document.createElement("button")
      row.type = "button"
      row.className = "join-item"
      row.dataset["id"] = candidate.id
      row.disabled = !candidate.onDevice
      const name = document.createElement("span")
      name.className = "join-name"
      name.textContent = candidate.name
      const detail = document.createElement("span")
      detail.className = "join-detail"
      detail.textContent = candidate.onDevice ? `${candidate.pageCount} ${candidate.pageCount === 1 ? "page" : "pages"}` : "Not on this device yet"
      row.append(name, detail)
      row.addEventListener("click", () => {
        chosen = candidate
        dialog.close("ok")
      })
      list.append(row)
    }
  }
  search.addEventListener("input", render)
  cancel.addEventListener("click", () => dialog.close(""))
  render()

  document.body.append(dialog)
  dialog.showModal()
  return new Promise((resolve) => {
    dialog.addEventListener("close", () => {
      dialog.remove()
      resolve(dialog.returnValue === "ok" ? chosen : null)
    })
  })
}
