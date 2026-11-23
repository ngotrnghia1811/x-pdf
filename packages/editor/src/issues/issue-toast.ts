import { EXCLUDE_ATTRIBUTE } from "./issue-model"

// The toast of the visual issue tool: "Issue sent. Thank you." and
// "Issue saved. It goes to the hub when you are home." (Q-A 2:10.3 lines 4 and 5).
// It is a part of the tool, so the picture of the page leaves it out.

const SHOW_MS = 5000
let node: HTMLElement | null = null
let timer = 0

export function showIssueToast(text: string): void {
  if (!node) {
    node = document.createElement("div")
    node.className = "issue-toast"
    node.setAttribute("role", "status")
    node.setAttribute(EXCLUDE_ATTRIBUTE, "true")
    node.dataset["noDraw"] = ""
    node.addEventListener("click", () => (node ? (node.hidden = true) : undefined))
    document.body.append(node)
  }
  node.textContent = text
  node.hidden = false
  window.clearTimeout(timer)
  timer = window.setTimeout(() => {
    if (node) node.hidden = true
  }, SHOW_MS)
}
