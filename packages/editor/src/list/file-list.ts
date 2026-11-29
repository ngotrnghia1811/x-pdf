import { makeBuildBadge, watchBuildBadge } from "../app/build-badge"
import { icon } from "../app/icons"
import { queryWords } from "../app/fold-text"
import {
  loadListSearchMode,
  loadListSort,
  loadOpenGroups,
  loadRecent,
  loadRecentFolded,
  saveListSearchMode,
  saveListSort,
  saveOpenGroups,
  saveRecent,
  saveRecentFolded,
  type ListSearchMode,
} from "../app/prefs"
import type { ContentFile, ContentState } from "../content-search/content-index"
import type { ContentHit } from "../content-search/hits"
import type { FileInfo, GroupNode, ItemKind, Library, Result } from "../library/library-model"
import { CUSTOM_SORT, SORT_KINDS, SORT_LABELS, type SortChoice } from "../library/list-sort"
import { blockTag, TAG_COLORS, type TagColor } from "../library/tags"
import { askName, askNotebook, askYes, type NewNotebook } from "./ask-dialog"
import { contentLineButton, contentStatus, matchesText } from "./content-rows"
import { changeText, rowTime } from "./date-text"
import { displayPath, findItems, isFinding, type FoundItem } from "./find"
import { DragMove, type DragItem } from "./list-drag"
import { closeMenu, showMenu, type MenuItem } from "./popup-menu"
import { showTagMenu } from "./tag-menu"
import { openedRecent, recentDiagramId, recentExists, removedRecent, shownRecent, type ShownRecent } from "./recent"
import { el, folderIcon, indent, menuButton, tagDots, tintRow } from "./row-parts"
import { ThumbQueue } from "./thumbs"
import { markdownMenuItems } from "./markdown-menu"
import { DiagramsPart, type DiagramsPartOptions } from "../diagrams/diagrams-part"
import type { DiagramEntry } from "../diagrams/diagram-model"
import { FiguresPart } from "../figures/figures-part"

// The file list: the group tree, the PDFs of each group, and the Trash.
//
// A tap on a group opens or closes it and makes it the selected group. "Add
// PDF" and a PDF dropped on the window go into the selected group.
//
// Unit 1.4 (Q-A 7.5, Q-A 8.4): icons and first-page pictures, the date of
// the last change, color tags, the name search and the color filter (both
// show a flat list with the group path), and drag to move (list-drag.ts).
//
// Unit 4.8 (Q-A 2:1.5 line 1): the Diagrams part below Recent (diagrams-part.ts).
// It hides while a search or a color filter shows a flat list.
//
// Unit 4.13 (Q-A 2:17.2, Q-A 2:17.3): the sort button next to the color dots. Its menu picks Name,
// Date changed, Date added, Type or Custom, and Reverse order. The choice sorts the folders and the
// PDFs of every level, and stays on this device. Recent, the Diagrams part and a found list keep
// their own order. A drop on a line while another kind shows switches the list to Custom.
//
// Unit 4.13 (Q-A 2:18.2, Q-A 2:18.3): the switch "Names" and "Content" under the search box. In
// Content, a query shows one row for each PDF whose text has the words, with up to 3 lines around a
// match. A tap on a line opens the PDF at that page. The color dots still filter. The switch stays
// on this device. The text index is in content-search/.
//
// Unit 4.1 (Q-A 18.4): the Recent part above the groups, with the last 8 PDFs
// that this device opened (recent.ts). It hides while a search or a color
// filter shows a flat list. Unit 4.10 (Q-A 2:8.7 line 1): the diagrams that
// this device opened show in the same list.

// What the list needs of the text index (content-search/content-index.ts).
export interface ContentSource {
  search(query: string, accept: (file: ContentFile) => boolean): ContentHit[]
  state(): ContentState
  onChange(listener: () => void): void
}

export interface FileListActions {
  open(fileId: string): void
  // Opens a PDF at a page with the tool panel search on a word. Unit 4.13.
  openAt?(fileId: string, query: string, view: number): void
  // The text index of this device. Without it, the Content switch finds nothing.
  content?: ContentSource
  addFiles(files: File[], groupId: string | null): void
  emptyTrash(): Promise<void>
  message(text: string): void
  // False while the bytes of a PDF from another device are not here yet.
  hasBytes(sha256: string): boolean
  // The bytes of a PDF on this device, for its first-page picture.
  readBytes(sha256: string): Promise<Uint8Array | null>
  openSettings(): void
  // Makes a notebook (a 1-page A4 PDF) in a group. Unit 2.1.
  addNotebook(notebook: NewNotebook, groupId: string | null): void
  // Writes a new PDF with the ink and the page changes of a file (Export).
  exportFile(fileId: string): void
  // Only in the Mac app, which has a PDF folder.
  showInFinder?: { file(fileId: string): void; group(groupId: string): void }
  importMarkdown?: () => void
  // The oc2 diagrams of the Macs. Unit 4.8.
  diagrams?: Omit<DiagramsPartOptions, "changed">
}

// The cog button that opens Settings (Q-A 6.3).
export function settingsButton(open: () => void): HTMLButtonElement {
  const button = el("button", "bar-button cog")
  button.append(icon("cog"))
  button.type = "button"
  button.title = "Settings"
  button.setAttribute("aria-label", "Settings")
  button.dataset["action"] = "settings"
  button.addEventListener("click", open)
  return button
}

function pagesText(count: number): string {
  return count === 1 ? "1 page" : `${count} pages`
}

// The wait after the last key, before a content search runs.
const TYPE_WAIT_MS = 150
// The wait before the results follow a change of the text index.
const INDEX_WAIT_MS = 300

// Two equal texts mean the same results.
function hitsSign(hits: ContentHit[]): string {
  return hits.map((hit) => `${hit.fileId}:${hit.count}:${hit.lines.map((line) => line.view).join(",")}`).join("|")
}

export class FileList {
  readonly element: HTMLElement
  private readonly tree: HTMLElement
  private readonly rows: HTMLElement
  private readonly header: HTMLElement
  private readonly badge: HTMLElement
  private readonly targetLine: HTMLElement
  private readonly importNote: HTMLElement
  private readonly search: HTMLInputElement
  private readonly filterDots = new Map<TagColor, HTMLButtonElement>()
  private readonly topTarget: HTMLElement
  private readonly sortButton: HTMLButtonElement
  private sort = loadListSort()
  // The switch under the search box and the status line of the text reader (unit 4.13).
  private listMode: ListSearchMode = loadListSearchMode()
  private readonly modeButtons = new Map<ListSearchMode, HTMLButtonElement>()
  private readonly contentStatusLine: HTMLElement
  private typeTimer = 0
  private indexTimer = 0
  // What the content results showed at the last draw, as one text.
  private shownHits = ""
  private readonly thumbs: ThumbQueue
  private readonly openGroups = loadOpenGroups()
  private recent = loadRecent()
  private recentFolded = loadRecentFolded()
  private readonly diagramsPart: DiagramsPart | null
  // The node of the Diagrams part in the list now, or null when the list has none.
  private diagramsNode: HTMLElement | null = null
  // The Figures part (unit 4.14). It sits below Diagrams and shows in the plain list only.
  private readonly figuresPart: FiguresPart
  // The Recent part in the list now, and what its diagram rows showed at the last draw.
  private recentNode: HTMLElement | null = null
  private recentSign = ""
  private selected: string | null = null
  private trashOpen = false
  private query = ""
  private color: TagColor | null = null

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
    const notebook = el("button", "bar-button", "New notebook")
    notebook.type = "button"
    notebook.dataset["action"] = "new-notebook"
    notebook.addEventListener("click", () => void this.askNewNotebook())
    const newGroup = el("button", "bar-button", "New group")
    newGroup.type = "button"
    newGroup.dataset["action"] = "new-group"
    newGroup.addEventListener("click", () => void this.askNewGroup(null))
    if (actions.importMarkdown) {
      const plus = el("button", "bar-button primary", "+")
      plus.type = "button"
      plus.dataset["action"] = "add-menu"
      plus.setAttribute("aria-label", "Add")
      plus.addEventListener("click", () => showMenu(plus, [
        { label: "Add PDF", run: () => input.click() },
        { label: "New notebook", run: () => void this.askNewNotebook() },
        ...markdownMenuItems(actions.importMarkdown),
      ]))
      // WHY: the PDF picker stays in the DOM for the native dialog and existing Add PDF checks.
      add.hidden = true
      header.append(plus, add)
    } else header.append(add, notebook)
    // WHY at the right end: the iPad user must see which build runs (Q-A 2:12.1, Q-A 2:14.3).
    // The sync status comes later (showStatus) and moves the badge behind itself.
    this.badge = makeBuildBadge()
    header.append(newGroup, settingsButton(() => actions.openSettings()), this.badge)
    watchBuildBadge(this.badge, header)
    this.header = header

    const find = el("div", "find-bar")
    const searchBox = el("label", "search-box")
    this.search = el("input", "list-search")
    this.search.type = "search"
    this.search.placeholder = "Search PDF names"
    this.search.setAttribute("aria-label", "Search PDF names")
    this.search.autocomplete = "off"
    this.search.spellcheck = false
    this.search.addEventListener("input", () => {
      this.query = this.search.value
      // WHY the wait: a content search reads the text of every PDF. It runs when the typing pauses.
      if (this.contentMode()) this.renderSoon()
      else this.render()
    })
    searchBox.append(icon("search"), this.search)
    // The switch "Names" and "Content" (Q-A 2:18.2 line 1). It has its own class names, because the
    // steps of the tool panel search find `.search-mode`, and this list stays in the page.
    const modes = el("div", "list-modes")
    modes.setAttribute("role", "group")
    modes.setAttribute("aria-label", "Search in")
    for (const [mode, label] of [["names", "Names"], ["content", "Content"]] as const) {
      const button = el("button", "list-mode", label)
      button.type = "button"
      button.dataset["action"] = "list-search-mode"
      button.dataset["mode"] = mode
      button.addEventListener("click", () => this.setListMode(mode))
      this.modeButtons.set(mode, button)
      modes.append(button)
    }
    const searchColumn = el("div", "search-column")
    searchColumn.append(searchBox, modes)
    this.contentStatusLine = el("p", "content-status")
    this.contentStatusLine.setAttribute("role", "status")
    this.contentStatusLine.hidden = true
    const filter = el("div", "tag-filter")
    filter.setAttribute("role", "group")
    filter.setAttribute("aria-label", "Show only one color")
    for (const tag of TAG_COLORS) {
      const dot = el("button", "tag-filter-dot")
      dot.type = "button"
      dot.dataset["tag"] = tag.tag
      dot.title = `Show only ${tag.name}`
      dot.setAttribute("aria-label", dot.title)
      dot.style.setProperty("--tag", tag.color)
      dot.addEventListener("click", () => {
        this.color = this.color === tag.tag ? null : tag.tag
        this.render()
      })
      this.filterDots.set(tag.tag, dot)
      filter.append(dot)
    }
    // The sort button (unit 4.13, Q-A 2:17.3 line 1): a 44 px target like the color dots.
    this.sortButton = el("button", "sort-button")
    this.sortButton.type = "button"
    this.sortButton.dataset["action"] = "sort"
    this.sortButton.setAttribute("aria-haspopup", "menu")
    this.sortButton.append(icon("sort"))
    this.sortButton.addEventListener("click", () => showMenu(this.sortButton, this.sortMenu()))
    // The "Top level" drop target shows over the find bar during a drag.
    this.topTarget = el("div", "top-target", "Top level")
    this.topTarget.dataset["drop"] = ""
    this.topTarget.hidden = true
    find.append(searchColumn, filter, this.sortButton, this.topTarget)

    this.targetLine = el("p", "target-line")
    this.importNote = el("p", "target-line markdown-note")
    this.importNote.setAttribute("role", "status")
    this.importNote.hidden = true
    this.tree = el("div", "tree")
    this.rows = el("div", "rows")
    this.tree.append(this.rows)
    root.append(header, find, this.contentStatusLine, this.targetLine, this.importNote, this.tree)
    this.showListMode()
    this.element = root
    this.thumbs = new ThumbQueue({ readBytes: actions.readBytes }, this.tree)
    new DragMove({
      root: this.tree,
      canMove: (item, target) => library.canMove(item.kind, item.id, target),
      move: (item, target) => this.moveItem(item, target),
      canPlace: (item, parentId, beforeId) => library.canPlace(item.kind, item.id, parentId, beforeId, this.sort),
      place: (item, parentId, beforeId) => this.placeItem(item, parentId, beforeId),
      dragging: (on) => (this.topTarget.hidden = !on),
    })
    library.doc.on("update", () => this.render())
    // WHY the wait: the reader ends a PDF about every 100 ms. A list that draws at each end
    // would flicker and would close an open row menu. The list draws again only in content results.
    actions.content?.onChange(() => this.indexChanged())
    this.diagramsPart = actions.diagrams ? new DiagramsPart({ ...actions.diagrams, changed: () => this.render() }) : null
    this.figuresPart = new FiguresPart({
      figures: () => library.figures(),
      hasBytes: (sha256) => actions.hasBytes(sha256),
      attachThumb: (holder, sha256) => this.thumbs.attach(holder, sha256),
      open: (fileId) => actions.open(fileId),
      tagMenu: (box, fileId) => this.tagMenu(box, "file", fileId),
      changed: () => this.render(),
    })
    // WHY not while hidden: an open diagram changes its draft often. The route draws the list again on Back.
    // WHY only the part and not render(): render() closes the open row menu. A link status change
    // or a bridge write must not take a menu away from the user (the full editor check found this).
    actions.diagrams?.sync.onChange(() => {
      if (!this.element.hidden) this.refreshDiagrams()
    })
    this.render()
  }

  // Draws the Diagrams part again and leaves the rest of the list alone.
  private refreshDiagrams(): void {
    // The part is not in the list while a search or a color filter shows found rows.
    if (!this.diagramsPart || isFinding(this.query, this.color)) return
    this.refreshRecent()
    const next = this.diagramsPart.element()
    const old = this.diagramsNode
    // WHY a full render when the part appears: its place depends on the Recent part.
    if (!old) {
      if (next) this.render()
      return
    }
    if (next) old.replaceWith(next)
    else old.remove()
    this.diagramsNode = next
  }

  // Shows the sync status at the end of the top bar.
  showStatus(element: HTMLElement): void {
    // The badge stays the last item of the bar (Q-A 2:14.3 line 1).
    this.header.append(element, this.badge)
  }

  // The selected group, or null for the top level.
  selectedGroup(): string | null {
    return this.selected !== null && this.library.group(this.selected) ? this.selected : null
  }

  importing(text: string): void {
    this.importNote.textContent = text
    this.importNote.hidden = text === ""
  }

  // A PDF was opened on this device (a new PDF or notebook too). The list is
  // hidden then, and the route draws it again when the PDF closes.
  opened(fileId: string): void {
    // WHY not a figure: the Recent part shows PDF rows, with Rename, Move and Delete. A figure has
    // its own part, and x-pdf never renames, moves or trashes a PNG (unit 4.14, Q-A 2:16.4 line 4).
    if (this.library.file(fileId)?.figure) return
    this.pushRecent(fileId)
  }

  // A diagram was opened on this device (Q-A 2:8.7 line 1). The same list holds it.
  openedDiagram(key: string): void {
    this.pushRecent(recentDiagramId(key))
  }

  private pushRecent(id: string): void {
    const sync = this.actions.diagrams?.sync
    const diagrams = sync ? { listed: sync.listed, has: (key: string) => sync.entry(key) !== null } : null
    this.recent = openedRecent(this.recent, id, (other) => recentExists(other, (fileId) => this.library.file(fileId) !== null, diagrams))
    saveRecent(this.recent)
  }

  render(): void {
    closeMenu()
    this.thumbs.forgetHolders()
    for (const [tag, dot] of this.filterDots) dot.setAttribute("aria-pressed", String(tag === this.color))
    this.showSort()
    this.showContentStatus()
    const target = this.selectedGroup()
    this.targetLine.textContent = `New PDFs go to: ${target === null ? "the top level" : this.library.groupPath(target).split("/").join(" / ")}`
    const finding = isFinding(this.query, this.color)
    this.element.dataset["finding"] = String(finding)
    if (finding && this.contentMode()) {
      this.rows.replaceChildren(...this.contentRows())
      return
    }
    if (finding) {
      const found = findItems(this.library, this.query, this.color)
      const nodes = found.map((item) => this.foundRow(item))
      if (nodes.length === 0) nodes.push(el("p", "empty", "Nothing matches."))
      this.rows.replaceChildren(...nodes)
      return
    }
    const tree = this.library.tree(this.sort)
    const nodes: HTMLElement[] = []
    const recent = this.recentSection()
    this.recentNode = recent
    if (recent) nodes.push(recent)
    const diagrams = this.diagramsPart?.element() ?? null
    this.diagramsNode = diagrams
    if (diagrams) nodes.push(diagrams)
    const figures = this.figuresPart.element()
    if (figures) nodes.push(figures)
    this.appendLevel(nodes, tree.groups, tree.files, 0, null)
    if (tree.groups.length === 0 && tree.files.length === 0) nodes.push(el("p", "empty", "No PDFs yet. Tap Add PDF."))
    nodes.push(this.trashSection())
    this.rows.replaceChildren(...nodes)
  }

  // ---- Content search (unit 4.13) -----------------------------------------

  // True when the list shows content results: the Content switch and at least one word.
  private contentMode(): boolean {
    return this.listMode === "content" && queryWords(this.query).length > 0
  }

  private renderSoon(): void {
    window.clearTimeout(this.typeTimer)
    this.typeTimer = window.setTimeout(() => this.render(), TYPE_WAIT_MS)
  }

  private setListMode(mode: ListSearchMode): void {
    if (mode === this.listMode) return
    this.listMode = mode
    saveListSearchMode(mode)
    this.showListMode()
    this.render()
  }

  // The pressed button and the words of the search box.
  private showListMode(): void {
    for (const [mode, button] of this.modeButtons) button.setAttribute("aria-pressed", String(mode === this.listMode))
    const text = this.listMode === "content" ? "Search PDF content" : "Search PDF names"
    this.search.placeholder = text
    this.search.setAttribute("aria-label", text)
  }

  // The line "Reading the text of N of M PDFs". It shows in Content only.
  private showContentStatus(): void {
    const content = this.actions.content
    const text = this.listMode === "content" && content ? contentStatus(content.state()) : ""
    this.contentStatusLine.textContent = text
    this.contentStatusLine.hidden = text === ""
  }

  // The text index read more text. The list draws content results again only when they changed.
  private indexChanged(): void {
    if (this.element.hidden) return
    this.showContentStatus()
    if (!this.contentMode() || this.indexTimer !== 0) return
    this.indexTimer = window.setTimeout(() => {
      this.indexTimer = 0
      if (this.element.hidden || !this.contentMode()) return
      if (hitsSign(this.contentHits()) !== this.shownHits) this.render()
    }, INDEX_WAIT_MS)
  }

  private contentHits(): ContentHit[] {
    const color = this.color
    return this.actions.content?.search(this.query, (file) => color === null || (this.library.file(file.id)?.tags.includes(color) ?? false)) ?? []
  }

  private contentRows(): HTMLElement[] {
    const hits = this.contentHits()
    this.shownHits = hitsSign(hits)
    const nodes: HTMLElement[] = []
    for (const hit of hits) {
      const file = this.library.file(hit.fileId)
      if (file) nodes.push(this.contentHit(file, hit))
    }
    if (nodes.length === 0) {
      const reading = this.actions.content?.state().reading ?? false
      nodes.push(el("p", "empty", reading ? "Nothing matches yet." : "Nothing matches."))
    }
    return nodes
  }

  // One PDF with a match: its row with the group path and the number of matches, then up to 3
  // lines. A tap on a line opens the PDF at that page.
  private contentHit(file: FileInfo, hit: ContentHit): HTMLElement {
    const wrap = el("div", "content-hit")
    const row = this.fileRow(file, 0, displayPath(this.library, file.groupId))
    row.querySelector(".row-sub")?.append(el("span", "row-matches", matchesText(hit.count)))
    const lines = el("div", "content-lines")
    const word = this.query.trim()
    for (const line of hit.lines) lines.append(contentLineButton(line, () => this.openAt(file.id, word, line.view)))
    wrap.append(row, lines)
    return wrap
  }

  private openAt(fileId: string, word: string, view: number): void {
    if (this.actions.openAt) this.actions.openAt(fileId, word, view)
    else this.actions.open(fileId)
  }

  // `inherited` is the tag of the nearest open tagged folder above this level. An open tagged folder
  // tints one block: its own row and every row inside it (unit 4.11, Q-A 2:10.2 lines 4 and 5).
  // `parentId` is the group that holds this level, null at the top. Each row keeps it in data-parent, and
  // the depth in data-depth. WHY: the drop line of a drag reads them (drop-aim.ts, unit 4.13).
  private appendLevel(out: HTMLElement[], groups: GroupNode[], files: FileInfo[], depth: number, inherited: TagColor | null, parentId: string | null = null): void {
    const mark = (row: HTMLElement): HTMLElement => {
      row.dataset["parent"] = parentId ?? ""
      row.dataset["depth"] = String(depth)
      return row
    }
    for (const group of groups) {
      out.push(mark(this.groupRow(group, depth, inherited)))
      if (this.openGroups.has(group.id)) this.appendLevel(out, group.groups, group.files, depth + 1, blockTag(group.tags, inherited), group.id)
    }
    for (const file of files) out.push(mark(this.fileRow(file, depth, null, false, inherited)))
  }

  // ---- Rows ---------------------------------------------------------------

  private baseRow(kind: ItemKind, id: string, name: string, depth: number, extra = ""): HTMLElement {
    const row = el("div", `row ${kind}${extra}`)
    row.dataset[kind === "file" ? "fileId" : "groupId"] = id
    row.dataset["name"] = name
    row.dataset["drag"] = kind
    row.dataset["id"] = id
    if (kind === "group") row.dataset["drop"] = id
    row.style.setProperty("--depth", String(depth))
    row.append(indent(depth))
    return row
  }

  private groupRow(group: GroupNode, depth: number, inherited: TagColor | null = null): HTMLElement {
    const open = this.openGroups.has(group.id)
    const row = this.baseRow("group", group.id, group.name, depth, group.id === this.selected ? " selected" : "")
    tintRow(row, group.tags, inherited)
    folderIcon(row, group.tags)
    const main = el("button", "row-main")
    main.type = "button"
    const text = el("span", "row-text")
    text.append(el("span", "row-name", group.name))
    main.append(el("span", "twisty", open ? "▾" : "▸"), icon("group", "row-icon"), text, tagDots(group.tags))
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
    row.append(main, this.groupMenu(row, group.id, group.name))
    return row
  }

  // A PDF row. `path` is the group path in a found list, else null.
  // `recent` is true for a row of the Recent part: the same row and the same
  // menu, plus "Remove from Recent".
  // `inherited` is the tag of the open tagged folder that holds the row. Recent and a found list pass none.
  private fileRow(file: FileInfo, depth: number, path: string | null, recent = false, inherited: TagColor | null = null): HTMLElement {
    const row = this.baseRow("file", file.id, file.name, depth, path === null || recent ? "" : " found")
    tintRow(row, file.tags, inherited)
    // WHY not the class "file": the steps of the browser checks find the row of
    // a PDF in the tree by `.row.file[data-name]`, and the Recent part shows
    // the same PDF a second time.
    if (recent) row.classList.replace("file", "recent-row")
    const main = el("button", "row-main")
    main.type = "button"
    const here = this.actions.hasBytes(file.sha256)
    if (!here) row.classList.add("downloading")
    const thumb = el("span", "thumb")
    thumb.append(icon("file", "row-icon"))
    if (here) this.thumbs.attach(thumb, file.sha256)
    const text = el("span", "row-text")
    const sub = el("span", "row-sub")
    sub.append(el("span", "row-detail", here ? pagesText(file.pageCount) : "Downloading"), el("span", "row-date", changeText(rowTime(file), Date.now())))
    if (path !== null) sub.append(el("span", "row-path", path))
    text.append(el("span", "row-name", file.name), sub)
    main.append(thumb, text, tagDots(file.tags))
    main.addEventListener("click", () => this.actions.open(file.id))
    const menu = menuButton("PDF menu")
    const finder = this.actions.showInFinder
    menu.addEventListener("click", () =>
      showMenu(menu, [
        ...(recent ? [{ label: "Remove from Recent", item: "remove-recent", run: () => this.removeRecent(file.id) }] : []),
        { label: "Rename", run: () => void this.askRename(file.name, (name) => this.library.renameFile(file.id, name)) },
        { label: "Move to group", run: () => this.moveMenu(menu, file) },
        { label: "Color tags", run: () => this.tagMenu(menu.getBoundingClientRect(), "file", file.id) },
        { label: "Export", item: "export", run: () => this.actions.exportFile(file.id) },
        ...(finder ? [{ label: "Show in Finder", run: () => finder.file(file.id) }] : []),
        { label: "Delete", danger: true, run: () => this.report(this.library.trashFile(file.id)) },
      ]),
    )
    if (finder) this.finderMenu(row, () => finder.file(file.id))
    row.append(main, menu)
    return row
  }

  private foundRow(item: FoundItem): HTMLElement {
    if (item.file) return this.fileRow(item.file, 0, item.path)
    const group = item.group as NonNullable<FoundItem["group"]>
    const row = this.baseRow("group", group.id, group.name, 0, " found")
    tintRow(row, group.tags)
    folderIcon(row, group.tags)
    const main = el("button", "row-main")
    main.type = "button"
    const text = el("span", "row-text")
    const sub = el("span", "row-sub")
    sub.append(el("span", "row-path", item.path))
    text.append(el("span", "row-name", group.name), sub)
    main.append(icon("group", "row-icon"), text, tagDots(group.tags))
    main.addEventListener("click", () => this.reveal(group.id))
    row.append(main, this.groupMenu(row, group.id, group.name))
    return row
  }

  // The Recent part: a fold button and the rows. Null when nothing shows, so
  // the part takes no space and has no empty heading.
  private recentSection(): HTMLElement | null {
    const items = this.recentItems()
    this.recentSign = this.recentDiagramSign()
    if (items.length === 0) return null
    const section = el("div", "recent")
    section.dataset["folded"] = String(this.recentFolded)
    const head = el("button", "recent-head")
    head.type = "button"
    head.dataset["action"] = "recent-fold"
    head.setAttribute("aria-expanded", String(!this.recentFolded))
    head.append(el("span", "twisty", this.recentFolded ? "▸" : "▾"), el("span", "recent-title", "Recent"))
    head.addEventListener("click", () => {
      this.recentFolded = !this.recentFolded
      saveRecentFolded(this.recentFolded)
      this.render()
    })
    section.append(head)
    if (!this.recentFolded) {
      for (const item of items) {
        if (item.kind === "file") section.append(this.fileRow(item.file, 0, displayPath(this.library, item.file.groupId), true))
        else if (this.diagramsPart) section.append(this.diagramsPart.recentRow(item.entry, () => this.removeRecent(item.id)))
      }
    }
    return section
  }

  // The PDFs and the diagrams to show in Recent, newest first.
  private recentItems(): ShownRecent<FileInfo, DiagramEntry>[] {
    const sync = this.actions.diagrams?.sync
    return shownRecent(this.recent, (id) => this.library.file(id), (key) => sync?.entry(key) ?? null).filter((item) => item.kind === "file" || this.diagramsPart !== null)
  }

  // Draws the Recent part again, and only it, when a diagram row of it changed. WHY: the Diagrams part
  // redraws alone when the hub changes an entry, and Recent must follow (Q-A 2:8.7 line 1). A full
  // render closes an open row menu, so the rest of the list stays as it is (step 17b of the check).
  private refreshRecent(): void {
    if (this.recentDiagramSign() === this.recentSign) return
    const next = this.recentSection()
    const old = this.recentNode
    if (old && next) old.replaceWith(next)
    else if (old) old.remove()
    else if (next) this.rows.prepend(next)
    this.recentNode = next
  }

  // What the diagram rows of Recent show, as one text. Two equal texts mean the same rows.
  private recentDiagramSign(): string {
    const sync = this.actions.diagrams?.sync
    const rows: string[] = []
    for (const item of this.recentItems()) {
      if (item.kind === "diagram") rows.push(`${item.entry.key}|${item.entry.title}|${item.entry.version}|${item.entry.time}|${item.entry.drawn}|${sync?.onDevice(item.entry)}`)
    }
    return rows.join("\n")
  }

  private removeRecent(id: string): void {
    this.recent = removedRecent(this.recent, id)
    saveRecent(this.recent)
    this.render()
  }

  private groupMenu(row: HTMLElement, id: string, name: string): HTMLButtonElement {
    const menu = menuButton("Group menu")
    const finder = this.actions.showInFinder
    menu.addEventListener("click", () =>
      showMenu(menu, [
        { label: "New subgroup", run: () => void this.askNewGroup(id) },
        { label: "Rename", run: () => void this.askRename(name, (next) => this.library.renameGroup(id, next)) },
        { label: "Color tags", run: () => this.tagMenu(menu.getBoundingClientRect(), "group", id) },
        ...(finder ? [{ label: "Show in Finder", run: () => finder.group(id) }] : []),
        { label: "Delete", danger: true, run: () => void this.deleteGroup(id, name) },
      ]),
    )
    if (finder) this.finderMenu(row, () => finder.group(id))
    return menu
  }

  // A right-click on a row in the Mac app (P17).
  private finderMenu(row: HTMLElement, show: () => void): void {
    row.addEventListener("contextmenu", (event) => {
      event.preventDefault()
      showMenu(row, [{ label: "Show in Finder", run: show }])
    })
  }

  // ---- Actions ------------------------------------------------------------

  // A tap on a group in a found list: back to the tree, with the group open.
  private reveal(groupId: string): void {
    this.query = ""
    this.search.value = ""
    this.color = null
    this.selected = groupId
    let at: string | null = groupId
    for (let steps = 0; at !== null && steps < 1000; steps++) {
      this.openGroups.add(at)
      at = this.library.group(at)?.parentId ?? null
    }
    saveOpenGroups(this.openGroups)
    this.render()
    this.rows.querySelector(`[data-group-id="${groupId}"]`)?.scrollIntoView({ block: "nearest" })
  }

  // The tags of one item: a tap adds or removes a color. The menu stays open,
  // so you can set more than one color.
  private tagMenu(box: DOMRect, kind: ItemKind, id: string): void {
    showTagMenu(
      box,
      () => (kind === "file" ? this.library.file(id)?.tags : this.library.group(id)?.tags) ?? [],
      (tags) => this.report(this.library.setTags(kind, id, tags)),
    )
  }

  // A drop of a drag to move. The same library methods as "Move to group",
  // so the folder link of the Mac app moves the file or folder on the disk.
  private moveItem(item: DragItem, target: string | null): void {
    const result = this.library.moveItem(item.kind, item.id, target)
    if (!result.ok) return this.actions.message(result.reason)
    if (target !== null) {
      this.openGroups.add(target)
      saveOpenGroups(this.openGroups)
      this.render()
    }
  }

  // A drop of a drag on a line between two rows (unit 4.13, Q-A 2:16.5). A place in another group moves
  // the item, so the folder link moves the file or folder on the disk. A place in the same group only
  // changes the order, and the folder link writes nothing for that.
  //
  // A drop while another kind than Custom shows switches the list to Custom at once, with the message
  // "Sort: Custom" (Q-A 2:17.3 line 4). WHY: a drag must never seem to do nothing. The library writes
  // the order that the list showed, with the item at its new place.
  private placeItem(item: DragItem, parentId: string | null, beforeId: string | null): void {
    const shown = this.sort
    const switching = shown.kind !== "custom"
    // WHY before the drop: the change of the library draws the list at once, and it must draw Custom.
    if (switching) this.sort = CUSTOM_SORT
    const result = this.library.placeItem(item.kind, item.id, parentId, beforeId, shown)
    if (!result.ok) {
      this.sort = shown
      return this.actions.message(result.reason)
    }
    if (switching) {
      saveListSort(CUSTOM_SORT)
      this.actions.message(`Sort: ${SORT_LABELS.custom}`)
    }
    // WHY open the group: the item goes into it, and the person sees where it is.
    if (parentId !== null && !this.openGroups.has(parentId)) {
      this.openGroups.add(parentId)
      saveOpenGroups(this.openGroups)
      this.render()
    }
  }

  // ---- Sort (unit 4.13, Q-A 2:17.2, Q-A 2:17.3) ----------------------------

  // The button tells the kind in use by its name and by a colored icon when it is not the default.
  private showSort(): void {
    const { kind, reverse } = this.sort
    const text = `Sort: ${SORT_LABELS[kind]}${reverse ? ", reversed" : ""}`
    this.sortButton.title = text
    this.sortButton.setAttribute("aria-label", text)
    this.sortButton.dataset["kind"] = kind
    this.sortButton.dataset["reverse"] = String(reverse)
    this.sortButton.dataset["active"] = String(kind !== "name" || reverse)
  }

  // A choice of this device. Custom has no reverse, so a pick of Custom clears it.
  private setSort(choice: SortChoice): void {
    this.sort = choice
    saveListSort(choice)
    this.render()
  }

  // The 5 kinds with a check mark on the one in use, then Reverse order. WHY grey in Custom: the
  // manual order has no direction (Q-A 2:17.3).
  private sortMenu(): MenuItem[] {
    const items: MenuItem[] = SORT_KINDS.map((kind) => ({
      label: SORT_LABELS[kind],
      item: `sort-${kind}`,
      checked: this.sort.kind === kind,
      run: () => this.setSort({ kind, reverse: kind === "custom" ? false : this.sort.reverse }),
    }))
    const custom = this.sort.kind === "custom"
    items.push({
      label: "Reverse order",
      item: "sort-reverse",
      checked: this.sort.reverse,
      disabled: custom,
      run: () => this.setSort({ kind: this.sort.kind, reverse: !this.sort.reverse }),
    })
    return items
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
        // WHY "item": the Trash holds PDFs and figures (unit 4.14, Q-A 3:3.4).
        const count = trashed.length === 1 ? "1 item" : `${trashed.length} items`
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

  private async askNewNotebook(): Promise<void> {
    const notebook = await askNotebook()
    if (notebook !== null) this.actions.addNotebook(notebook, this.selectedGroup())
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
