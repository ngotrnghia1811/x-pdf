import { icon } from "../app/icons"
import { loadDiagramFlips, loadDiagramsFolded, saveDiagramFlips, saveDiagramsFolded } from "../app/prefs"
import { changeText } from "../list/date-text"
import { blockTag, type TagColor } from "../library/tags"
import { showMenu } from "../list/popup-menu"
import { el, folderIcon, indent, menuButton, tagDots, tintRow } from "../list/row-parts"
import { showTagMenu } from "../list/tag-menu"
import { groupEntries, macFolderId, projectFolderId, type DiagramEntry } from "./diagram-model"
import type { DiagramSync } from "./diagram-sync"
import { rowNote } from "./save-state"

// The Diagrams part of the file list, below Recent (unit 4.8, Q-A 2:1.5 line 1).
// One folder for each Mac, one folder for each project, then a row for each
// diagram with its title and the time of the last change.
//
// A Mac folder starts open and a project folder starts closed. The user's
// changes stay on this device (prefs.ts).
//
// Unit 4.13 (Q-A 2:16.5 line 1): the Mac folders and the project folders have the "..." menu with
// the color tags, the tint block and the folder icon color of the groups. The tags sync through the
// "folders" map of the diagrams room (diagram-model.ts).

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
    // The tint block of unit 4.11 (Q-A 2:10.2): an open tagged folder tints its row and every row
    // inside it. A folder with its own tag shows its own tint. The same rule as the groups of the
    // file list, with the Mac folder as the outer block and the project folder inside it.
    const { sync } = this.options
    for (const group of groups) {
      const macId = macFolderId(group.mac)
      const macOpen = this.isOpen(macId, true)
      const macTags = sync.folderTags(macId)
      section.append(this.folder(macId, group.mac, group.projects.reduce((sum, project) => sum + project.diagrams.length, 0), 0, macOpen, "diagram-mac", macTags, null))
      if (!macOpen) continue
      const macBlock = blockTag(macTags, null)
      for (const project of group.projects) {
        const projectId = projectFolderId(group.mac, project.path)
        const projectOpen = this.isOpen(projectId, false)
        const projectTags = sync.folderTags(projectId)
        section.append(this.folder(projectId, project.project, project.diagrams.length, 1, projectOpen, "diagram-project", projectTags, macBlock))
        if (!projectOpen) continue
        const projectBlock = blockTag(projectTags, macBlock)
        for (const entry of project.diagrams) section.append(this.row(entry, projectBlock))
      }
    }
    return section
  }

  private folder(id: string, name: string, count: number, depth: number, open: boolean, kind: string, tags: readonly TagColor[], inherited: TagColor | null): HTMLElement {
    const row = el("div", `row diagram-folder ${kind}`)
    row.dataset["name"] = name
    row.dataset["diagramFolder"] = id
    row.style.setProperty("--depth", String(depth))
    tintRow(row, tags, inherited)
    folderIcon(row, tags)
    row.append(indent(depth))
    const main = el("button", "row-main")
    main.type = "button"
    main.setAttribute("aria-expanded", String(open))
    const text = el("span", "row-text")
    text.append(el("span", "row-name", name))
    main.append(el("span", "twisty", open ? "▾" : "▸"), icon("group", "row-icon"), text, el("span", "row-detail", String(count)), tagDots(tags))
    main.addEventListener("click", () => this.flip(id))
    // The "..." menu of a folder (unit 4.13, Q-A 2:16.5 line 1): the color tags, like a group.
    const menu = menuButton("Folder menu")
    menu.addEventListener("click", () =>
      showMenu(menu, [{ label: "Color tags", item: "folder-tags", run: () => this.tagMenu(menu.getBoundingClientRect(), id) }]),
    )
    row.append(main, menu)
    return row
  }

  // WHY the id of the row is the key: it is the same id as the open state, and it names the Mac or
  // the project path, so every device finds the same folder.
  private tagMenu(box: DOMRect, id: string): void {
    const { sync } = this.options
    showTagMenu(box, () => sync.folderTags(id), (tags) => sync.setFolderTags(id, tags))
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

  private row(entry: DiagramEntry, inherited: TagColor | null): HTMLElement {
    const { sync } = this.options
    const row = el("div", "row diagram")
    row.dataset["diagramKey"] = entry.key
    row.dataset["name"] = entry.title
    row.style.setProperty("--depth", "2")
    tintRow(row, [], inherited)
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
