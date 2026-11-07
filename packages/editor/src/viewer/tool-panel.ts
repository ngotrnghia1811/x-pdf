// The tool panel at the right of the PDF view (Q-A 10.4 note: "It should be in
// right side collapsible. We may add more tool there later.").
//
// The panel holds sections. Each section has a title and its own content.
// Search is the first and only section now. A later tool adds one more
// section with `addSection`.

export class ToolPanel {
  readonly element: HTMLElement

  constructor() {
    this.element = document.createElement("aside")
    this.element.className = "tool-panel"
    this.element.setAttribute("aria-label", "Tools")
    this.element.hidden = true
  }

  // Adds a section with a title. Returns the section element.
  addSection(id: string, title: string, content: HTMLElement): HTMLElement {
    const section = document.createElement("section")
    section.className = "tool-section"
    section.dataset["tool"] = id
    const heading = document.createElement("h2")
    heading.className = "tool-title"
    heading.textContent = title
    section.append(heading, content)
    this.element.append(section)
    return section
  }

  setOpen(open: boolean): void {
    this.element.hidden = !open
  }
}
