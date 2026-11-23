import { icon } from "../app/icons"
import { loadDiagramFlips, loadDiagramsFolded, saveDiagramFlips, saveDiagramsFolded } from "../app/prefs"
import { changeText } from "../list/date-text"
import { showMenu } from "../list/popup-menu"
import { el, indent, menuButton } from "../list/row-parts"
import { groupEntries, type DiagramEntry } from "./diagram-model"
import type { DiagramSync } from "./diagram-sync"
import { rowNote } from "./save-state"

// The Diagrams part of the file list, below Recent (unit 4.8, Q-A 2:1.5 line 1).
// One folder for each Mac, one folder for each project, then a row for each
// diagram with its title and the time of the last change.
//
// A Mac folder starts open and a project folder starts closed. The user's
// changes stay on this device (prefs.ts).

export interface DiagramsPartOptions {
  sync: DiagramSync
  open(key: string): void
  // Draws the file list again.
  changed(): void
}

export const NOT_DRAWN_TEXT = "Not drawn yet. Open it once in the Diagrams tab."

// The line below the title of a Recent row: the Mac, then the project.
export function recentPath(entry: Pick<DiagramEntry, "mac" | "project">): string {
  return `${entry.mac} > ${entry.project}`
}

export class DiagramsPart {
  private folded = loadDiagramsFolded()
  private readonly flips = loadDiagramFlips()

  constructor(private readonly options: DiagramsPartOptions) {}

  private isOpen(id: string, firstOpen: boolean): boolean {
    return firstOpen !== this.flips.has(id)
  }

  private flip(id: string): void {
    if (this.flips.has(id)) this.flips.delete(id)
    else this.flips.add(id)
    saveDiagramFlips(this.flips)
    this.options.changed()
  }

  // Null when no diagram is known, so the part takes no space.
  element(): HTMLElement | null {
    const groups = groupEntries(this.options.sync.entries())
    if (groups.length === 0) return null
    const section = el("div", "diagrams")
    section.dataset["folded"] = String(this.folded)
    const head = el("button", "diagrams-head")
    head.type = "button"
    head.dataset["action"] = "diagrams-fold"
    head.setAttribute("aria-expanded", String(!this.folded))
    head.append(el("span", "twisty", this.folded ? "▸" : "▾"), el("span", "recent-title", "Diagrams"))
    head.addEventListener("click", () => {
      this.folded = !this.folded
      saveDiagramsFolded(this.folded)
      this.options.changed()
    })
    section.append(head)
    if (this.folded) return section
    for (const group of groups) {
      const macId = `mac:${group.mac}`
      const macOpen = this.isOpen(macId, true)
      section.append(this.folder(macId, group.mac, group.projects.reduce((sum, project) => sum + project.diagrams.length, 0), 0, macOpen, "diagram-mac"))
      if (!macOpen) continue
      for (const project of group.projects) {
        const projectId = `project:${group.mac}|${project.path}`
        const projectOpen = this.isOpen(projectId, false)
        section.append(this.folder(projectId, project.project, project.diagrams.length, 1, projectOpen, "diagram-project"))
        if (!projectOpen) continue
        for (const entry of project.diagrams) section.append(this.row(entry))
      }
    }
    return section
  }

  private folder(id: string, name: string, count: number, depth: number, open: boolean, kind: string): HTMLElement {
    const row = el("div", `row diagram-folder ${kind}`)
    row.dataset["name"] = name
    row.dataset["diagramFolder"] = id
    row.style.setProperty("--depth", String(depth))
    row.append(indent(depth))
    const main = el("button", "row-main")
    main.type = "button"
    main.setAttribute("aria-expanded", String(open))
    const text = el("span", "row-text")
    text.append(el("span", "row-name", name))
    main.append(el("span", "twisty", open ? "▾" : "▸"), icon("group", "row-icon"), text, el("span", "row-detail", String(count)))
    main.addEventListener("click", () => this.flip(id))
    row.append(main)
    return row
  }

  // A row of the Recent part (Q-A 2:8.7 line 1): the look of a PDF row in Recent, with the Mac and
  // the project below the title. WHY not the class "diagram": the steps of the checks find the rows
  // of this part by `.row.diagram`, and Recent shows the same diagram a second time. WHY no drag:
  // a diagram cannot move into a group. The menu has one item, "Remove from Recent".
  recentRow(entry: DiagramEntry, remove: () => void): HTMLElement {
    const { sync } = this.options
    const row = el("div", "row recent-row recent-diagram")
    row.dataset["recentDiagram"] = entry.key
    row.dataset["name"] = entry.title
    row.append(indent(0))
    const main = el("button", "row-main")
    main.type = "button"
    const text = el("span", "row-text")
    const sub = el("span", "row-sub")
    const here = sync.onDevice(entry)
    if (!here) row.classList.add("downloading")
    sub.append(
      el("span", "row-detail", entry.drawn ? (here ? `Version ${entry.version}` : "Downloading") : NOT_DRAWN_TEXT),
      el("span", "row-date", changeText(entry.time, Date.now())),
      el("span", "row-path", recentPath(entry)),
    )
    text.append(el("span", "row-name", entry.title), sub)
    main.append(icon("file", "row-icon"), text)
    main.addEventListener("click", () => this.options.open(entry.key))
    const menu = menuButton("Diagram menu")
    menu.addEventListener("click", () => showMenu(menu, [{ label: "Remove from Recent", item: "remove-recent", run: remove }]))
    row.append(main, menu)
    return row
  }

  private row(entry: DiagramEntry): HTMLElement {
    const { sync } = this.options
    const row = el("div", "row diagram")
    row.dataset["diagramKey"] = entry.key
    row.dataset["name"] = entry.title
    row.style.setProperty("--depth", "2")
    row.append(indent(2))
    const main = el("button", "row-main")
    main.type = "button"
    const text = el("span", "row-text")
    const sub = el("span", "row-sub")
    const note = rowNote(sync.draft(entry.key))
    const here = sync.onDevice(entry)
    if (!here) row.classList.add("downloading")
    sub.append(el("span", "row-detail", entry.drawn ? (here ? `Version ${entry.version}` : "Downloading") : NOT_DRAWN_TEXT), el("span", "row-date", changeText(entry.time, Date.now())))
    text.append(el("span", "row-name", entry.title), sub)
    if (note !== "") {
      const warn = el("span", "diagram-row-note", note)
      warn.dataset["note"] = "1"
      text.append(warn)
    }
    main.append(icon("file", "row-icon"), text)
    main.addEventListener("click", () => this.options.open(entry.key))
    row.append(main)
    return row
  }
}
