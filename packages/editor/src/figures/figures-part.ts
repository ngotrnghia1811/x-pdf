import { icon } from "../app/icons"
import { loadFigureFlips, loadFiguresFolded, saveFigureFlips, saveFiguresFolded } from "../app/prefs"
import type { FileInfo } from "../library/library-model"
import { changeText } from "../list/date-text"
import { showMenu } from "../list/popup-menu"
import { el, indent, menuButton, tagDots, tintRow } from "../list/row-parts"
import { figureTree, type FigureFolder } from "./figure-tree"

// The Figures part of the file list, below Diagrams (unit 4.14, Q-A 2:16.4 line 3).
// One folder row for each folder of the figure folder, nested like the disk. One row for each PNG
// figure with a small picture, the name, the time of the last ink change, and the color tags.
//
// WHY no folder tags and no "Delete", "Rename" or "Move" in the menu of a figure: x-pdf never
// renames, moves or trashes a PNG on the disk (Q-A 2:16.4 line 4). A figure that a person deleted
// would come back at the next scan. Only the figure link moves a figure to the Trash, when its PNG
// is gone. The Trash holds a figure with its ink.
//
// The folders start open. The user's changes stay on this device (prefs.ts).

export interface FiguresPartOptions {
  figures(): FileInfo[]
  hasBytes(sha256: string): boolean
  // Fills the holder with the first-page picture of the bytes when they are on this device.
  attachThumb(holder: HTMLElement, sha256: string): void
  open(fileId: string): void
  tagMenu(box: DOMRect, fileId: string): void
  // Draws the file list again.
  changed(): void
}

export const NO_INK_TEXT = "No ink yet"

export class FiguresPart {
  private folded = loadFiguresFolded()
  private readonly flips = loadFigureFlips()

  constructor(private readonly options: FiguresPartOptions) {}

  private isOpen(path: string): boolean {
    return !this.flips.has(path)
  }

  private flip(path: string): void {
    if (this.flips.has(path)) this.flips.delete(path)
    else this.flips.add(path)
    saveFigureFlips(this.flips)
    this.options.changed()
  }

  // Null when no figure is known, so the part takes no space.
  element(): HTMLElement | null {
    const tree = figureTree(this.options.figures())
    if (tree.length === 0) return null
    const section = el("div", "figures")
    section.dataset["folded"] = String(this.folded)
    const head = el("button", "figures-head")
    head.type = "button"
    head.dataset["action"] = "figures-fold"
    head.setAttribute("aria-expanded", String(!this.folded))
    head.append(el("span", "twisty", this.folded ? "▸" : "▾"), el("span", "recent-title", "Figures"))
    head.addEventListener("click", () => {
      this.folded = !this.folded
      saveFiguresFolded(this.folded)
      this.options.changed()
    })
    section.append(head)
    if (!this.folded) for (const folder of tree) this.append(section, folder, 0)
    return section
  }

  private append(section: HTMLElement, folder: FigureFolder, depth: number): void {
    const open = this.isOpen(folder.path)
    section.append(this.folderRow(folder, depth, open))
    if (!open) return
    for (const child of folder.folders) this.append(section, child, depth + 1)
    for (const figure of folder.figures) section.append(this.row(figure, depth + 1))
  }

  private folderRow(folder: FigureFolder, depth: number, open: boolean): HTMLElement {
    const row = el("div", "row figure-folder")
    row.dataset["name"] = folder.name
    row.dataset["figureFolder"] = folder.path
    row.style.setProperty("--depth", String(depth))
    row.append(indent(depth))
    const main = el("button", "row-main")
    main.type = "button"
    main.setAttribute("aria-expanded", String(open))
    const text = el("span", "row-text")
    text.append(el("span", "row-name", folder.name))
    main.append(el("span", "twisty", open ? "▾" : "▸"), icon("group", "row-icon"), text, el("span", "row-detail", String(folder.count)))
    main.addEventListener("click", () => this.flip(folder.path))
    row.append(main)
    return row
  }

  // WHY not the class "file": the steps of the browser checks find the row of a PDF by
  // `.row.file[data-name]`, and a figure is not a PDF.
  private row(file: FileInfo, depth: number): HTMLElement {
    const { options } = this
    const row = el("div", "row figure")
    row.dataset["figureId"] = file.id
    row.dataset["name"] = file.name
    row.style.setProperty("--depth", String(depth))
    tintRow(row, file.tags, null)
    row.append(indent(depth))
    const main = el("button", "row-main")
    main.type = "button"
    const here = options.hasBytes(file.sha256)
    if (!here) row.classList.add("downloading")
    const thumb = el("span", "thumb")
    thumb.append(icon("file", "row-icon"))
    if (here) options.attachThumb(thumb, file.sha256)
    const text = el("span", "row-text")
    const sub = el("span", "row-sub")
    const inked = file.changedAt === null ? NO_INK_TEXT : changeText(file.changedAt, Date.now())
    sub.append(el("span", "row-detail", here ? inked : "Downloading"))
    text.append(el("span", "row-name", file.name), sub)
    main.append(thumb, text, tagDots(file.tags))
    main.addEventListener("click", () => options.open(file.id))
    const menu = menuButton("Figure menu")
    menu.addEventListener("click", () => showMenu(menu, [{ label: "Color tags", item: "figure-tags", run: () => options.tagMenu(menu.getBoundingClientRect(), file.id) }]))
    row.append(main, menu)
    return row
  }
}
