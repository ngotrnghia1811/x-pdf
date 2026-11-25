import type { ContentState } from "../content-search/content-index"
import type { ContentLine } from "../content-search/hits"
import { el } from "./row-parts"

// The parts of the content results in the file list (unit 4.13, Q-A 2:18.2 line 2). The text
// functions are pure. The line button is the only DOM code.

export function matchesText(count: number): string {
  return count === 1 ? "1 match" : `${count} matches`
}

function pdfsText(count: number): string {
  return count === 1 ? "1 PDF" : `${count} PDFs`
}

// The status line under the switch. An empty text means no line.
export function contentStatus(state: ContentState): string {
  if (!state.loaded) return "Loading the saved text of the PDFs."
  if (state.reading) return `Reading the text of ${state.done} of ${pdfsText(state.total)}`
  if (state.missing > 0) return `${pdfsText(state.missing)} not on this device yet. x-pdf reads each one when it arrives.`
  return ""
}

// One line of text around a match, with the word in bold. A tap opens the PDF at its page.
export function contentLineButton(line: ContentLine, open: () => void): HTMLButtonElement {
  const button = el("button", "content-line")
  button.type = "button"
  button.dataset["action"] = "content-line"
  button.dataset["view"] = String(line.view)
  const text = el("span", "content-text")
  text.append(line.before, el("strong", "content-match", line.match), line.after)
  button.append(el("span", "content-page", `p. ${line.view}`), text)
  button.addEventListener("click", open)
  return button
}
