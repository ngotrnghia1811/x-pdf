import { loadOpenGroups, saveOpenGroups } from "../app/prefs"
import type { FileInfo, GroupNode, Library, Result } from "../library/library-model"
import { askName, askYes } from "./ask-dialog"
import { closeMenu, showMenu, type MenuItem } from "./popup-menu"

// The file list: the group tree, the PDFs of each group, and the Trash.
//
// A tap on a group opens or closes it and makes it the selected group. "Add
// PDF" and a PDF dropped on the window go into the selected group.

export interface FileListActions {
  open(fileId: string): void
  addFiles(files: File[], groupId: string | null): void
  emptyTrash(): Promise<void>
  message(text: string): void
  // False while the bytes of a PDF from another device are not here yet.
  hasBytes(sha256: string): boolean
  openSettings(): void
  // Only in the Mac app, which has a PDF folder.
  showInFinder?: { file(fileId: string): void; group(groupId: string): void }
}

const DRAG_TYPE = "application/x-pdf-file-id"

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

// The cog button that opens Settings (Q-A 6.3).
export function settingsButton(open: () => void): HTMLButtonElement {
  const button = el("button", "bar-button cog", "⚙")
  button.type = "button"
  button.title = "Settings"
  button.setAttribute("aria-label", "Settings")
  button.dataset["action"] = "settings"
  button.addEventListener("click", open)
  return button
}

function menuButton(label: string): HTMLButtonElement {
  const button = el("button", "row-menu", "⋯")
  button.type = "button"
  button.title = label
  button.setAttribute("aria-label", label)
  return button
}

export class FileList {
  readonly element: HTMLElement
  private readonly tree: HTMLElement
  private readonly header: HTMLElement
  private readonly targetLine: HTMLElement
  readonly storageLine: HTMLElement
  private readonly openGroups = loadOpenGroups()
  private selected: string | null = null
  private trashOpen = false

  constructor(
    private readonly library: Library,
    private readonly actions: FileListActions,
  ) {
    const root = el("section", "file-list")
    const header = el("header", "list-bar")
    header.append(el("h1", "list-title", "x-pdf"))
    const add = el("label", "bar-button primary", "Add PDF")
    add.dataset["action"] = "add-pdf"
    const input = el("input", "file-input")
    input.type = "file"
    input.accept = "application/pdf,.pdf"
    input.multiple = true
    input.addEventListener("change", () => {
      const files = [...(input.files ?? [])]
      input.value = ""
      if (files.length > 0) actions.addFiles(files, this.selectedGroup())
    })
    add.append(input)
    const newGroup = el("button", "bar-button", "New group")
    newGroup.type = "button"
    newGroup.dataset["action"] = "new-group"
    newGroup.addEventListener("click", () => void this.askNewGroup(null))
    header.append(add, newGroup, settingsButton(() => actions.openSettings()))
    this.header = header
    this.targetLine = el("p", "target-line")
    this.tree = el("div", "tree")
    this.storageLine = el("p", "storage-line")
    root.append(header, this.targetLine, this.tree, this.storageLine)
    this.element = root
    library.doc.on("update", () => this.render())
    this.render()
  }

  // Shows the sync status at the end of the top bar.
  showStatus(element: HTMLElement): void {
    this.header.append(element)
  }

  // The selected group, or null for the top level.
  selectedGroup(): string | null {
    return this.selected !== null && this.library.group(this.selected) ? this.selected : null
  }

  render(): void {
    closeMenu()
    const tree = this.library.tree()
    const target = this.selectedGroup()
    this.targetLine.textContent = `New PDFs go to: ${target === null ? "the top level" : this.library.groupPath(target)}`
    const nodes: HTMLElement[] = []
    this.appendLevel(nodes, tree.groups, tree.files, 0)
    if (tree.groups.length === 0 && tree.files.length === 0) nodes.push(el("p", "empty", "No PDFs yet. Tap Add PDF."))
    nodes.push(this.trashSection())
    this.tree.replaceChildren(...nodes)
  }

  private appendLevel(out: HTMLElement[], groups: GroupNode[], files: FileInfo[], depth: number): void {
    for (const group of groups) {
      out.push(this.groupRow(group, depth))
      if (this.openGroups.has(group.id)) this.appendLevel(out, group.groups, group.files, depth + 1)
    }
    for (const file of files) out.push(this.fileRow(file, depth))
  }

  private groupRow(group: GroupNode, depth: number): HTMLElement {
    const open = this.openGroups.has(group.id)
    const row = el("div", `row group${group.id === this.selected ? " selected" : ""}`)
    row.dataset["groupId"] = group.id
    row.dataset["name"] = group.name
    row.style.setProperty("--depth", String(depth))
    const main = el("button", "row-main")
    main.type = "button"
    main.append(el("span", "twisty", open ? "▾" : "▸"), el("span", "row-name", group.name))
    main.setAttribute("aria-expanded", String(open))
    main.addEventListener("click", () => {
      // The first tap selects and opens. A tap on the selected group closes it.
      if (this.selected !== group.id) {
        this.selected = group.id
        this.openGroups.add(group.id)
      } else if (open) {
        this.openGroups.delete(group.id)
        this.selected = null
      } else {
        this.openGroups.add(group.id)
      }
      saveOpenGroups(this.openGroups)
      this.render()
    })
    const menu = menuButton("Group menu")
    const finder = this.actions.showInFinder
    menu.addEventListener("click", () =>
      showMenu(menu, [
        { label: "New subgroup", run: () => void this.askNewGroup(group.id) },
        { label: "Rename", run: () => void this.askRename(group.name, (name) => this.library.renameGroup(group.id, name)) },
        ...(finder ? [{ label: "Show in Finder", run: () => finder.group(group.id) }] : []),
        { label: "Delete", danger: true, run: () => void this.deleteGroup(group.id, group.name) },
      ]),
    )
    if (finder) this.finderMenu(row, () => finder.group(group.id))
    row.addEventListener("dragover", (event) => {
      if (!event.dataTransfer?.types.includes(DRAG_TYPE)) return
      event.preventDefault()
      row.classList.add("drop")
    })
    row.addEventListener("dragleave", () => row.classList.remove("drop"))
    row.addEventListener("drop", (event) => {
      const fileId = event.dataTransfer?.getData(DRAG_TYPE)
      if (!fileId) return
      event.preventDefault()
      event.stopPropagation()
      row.classList.remove("drop")
      this.report(this.library.moveFile(fileId, group.id))
    })
    row.append(main, menu)
    return row
  }

  private fileRow(file: FileInfo, depth: number): HTMLElement {
    const row = el("div", "row file")
    row.dataset["fileId"] = file.id
    row.dataset["name"] = file.name
    row.style.setProperty("--depth", String(depth))
    row.draggable = true
    row.addEventListener("dragstart", (event) => event.dataTransfer?.setData(DRAG_TYPE, file.id))
    const main = el("button", "row-main")
    main.type = "button"
    const here = this.actions.hasBytes(file.sha256)
    if (!here) row.classList.add("downloading")
    main.append(el("span", "row-name", file.name), el("span", "row-detail", !here ? "Downloading" : file.pageCount === 1 ? "1 page" : `${file.pageCount} pages`))
    main.addEventListener("click", () => this.actions.open(file.id))
    const menu = menuButton("PDF menu")
    const finder = this.actions.showInFinder
    menu.addEventListener("click", () =>
      showMenu(menu, [
        { label: "Rename", run: () => void this.askRename(file.name, (name) => this.library.renameFile(file.id, name)) },
        { label: "Move to group", run: () => this.moveMenu(menu, file) },
        ...(finder ? [{ label: "Show in Finder", run: () => finder.file(file.id) }] : []),
        { label: "Delete", danger: true, run: () => this.report(this.library.trashFile(file.id)) },
      ]),
    )
    if (finder) this.finderMenu(row, () => finder.file(file.id))
    row.append(main, menu)
    return row
  }

  // A right-click on a row in the Mac app (P17).
  private finderMenu(row: HTMLElement, show: () => void): void {
    row.addEventListener("contextmenu", (event) => {
      event.preventDefault()
      showMenu(row, [{ label: "Show in Finder", run: show }])
    })
  }

  private moveMenu(anchor: HTMLElement, file: FileInfo): void {
    const items: MenuItem[] = []
    if (file.groupId !== null) items.push({ label: "Top level", run: () => this.report(this.library.moveFile(file.id, null)) })
    for (const { id, path } of this.library.groupPaths()) {
      if (id === file.groupId) continue
      items.push({ label: path, run: () => this.report(this.library.moveFile(file.id, id)) })
    }
    if (items.length === 0) {
      this.actions.message("There is no group. Make one with New group.")
      return
    }
    showMenu(anchor, items)
  }

  private trashSection(): HTMLElement {
    const trashed = this.library.trash()
    const section = el("div", "trash")
    const row = el("div", "row trash-row")
    const main = el("button", "row-main")
    main.type = "button"
    main.dataset["action"] = "trash"
    main.append(el("span", "twisty", this.trashOpen ? "▾" : "▸"), el("span", "row-name", "Trash"), el("span", "row-detail", String(trashed.length)))
    main.addEventListener("click", () => {
      this.trashOpen = !this.trashOpen
      this.render()
    })
    row.append(main)
    section.append(row)
    if (!this.trashOpen) return section
    for (const file of trashed) {
      const item = el("div", "row trashed")
      item.dataset["fileId"] = file.id
      item.dataset["name"] = file.name
      item.append(el("span", "row-name", file.name))
      const restore = el("button", "bar-button", "Restore")
      restore.type = "button"
      restore.dataset["action"] = "restore"
      restore.addEventListener("click", () => this.report(this.library.restoreFile(file.id)))
      item.append(restore)
      section.append(item)
    }
    if (trashed.length > 0) {
      const empty = el("button", "bar-button danger", "Empty Trash")
      empty.type = "button"
      empty.dataset["action"] = "empty-trash"
      empty.addEventListener("click", () => {
        const count = trashed.length === 1 ? "1 PDF" : `${trashed.length} PDFs`
        void askYes(`Delete ${count} and their ink for good? You cannot undo this.`, "Empty Trash").then((yes) => {
          if (!yes) return
          this.actions.emptyTrash().catch((error: unknown) => this.actions.message(`Empty Trash failed: ${error instanceof Error ? error.message : String(error)}`))
        })
      })
      section.append(empty)
    } else {
      section.append(el("p", "empty", "The Trash is empty."))
    }
    return section
  }

  private async askNewGroup(parentId: string | null): Promise<void> {
    const name = await askName(parentId === null ? "Name of the new group:" : "Name of the new subgroup:")
    if (name === null) return
    const result = this.library.createGroup(name, parentId)
    if (!result.ok) return this.actions.message(result.reason)
    if (parentId !== null) {
      this.openGroups.add(parentId)
      saveOpenGroups(this.openGroups)
      this.render()
    }
  }

  private async askRename(current: string, apply: (name: string) => Result): Promise<void> {
    const name = await askName("New name:", current)
    if (name === null || name.trim() === current) return
    this.report(apply(name))
  }

  private async deleteGroup(id: string, name: string): Promise<void> {
    if (!(await askYes(`Delete the group "${name}"? Its PDFs and subgroups move to the group above it.`, "Delete"))) return
    this.report(this.library.deleteGroup(id))
  }

  private report(result: Result<unknown>): void {
    if (!result.ok) this.actions.message(result.reason)
  }
}
