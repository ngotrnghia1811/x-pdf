import type { ItemKind } from "../library/library-model"
import { aimAtLine, type Aim } from "./drop-aim"
import { el } from "./row-parts"

// Drag to move in the file list (Q-A 8.4 line 4).
//
// - Finger and stylus: press and hold a row for 0.5 s, then drag it. A
//   finger that moves before that scrolls the list as usual.
// - Mouse: a drag that moves more than a few pixels.
// - A drop on the middle of a group row moves the item into that group. A drop on "Top
//   level" takes it out of all groups.
// - A drop on a line between two rows puts the item at that place of a level (unit 4.13,
//   Q-A 2:15.2, Q-A 2:16.5). The line shows where. drop-target.ts decides which one.
//
// WHY pointer events and not the HTML drag events: iPad Safari starts an HTML
// drag of a row with its own long press and look, and a mouse drag in the
// Mac app works with the same code. The drop of a PDF file from Finder onto
// the window still uses the HTML drag events (main.ts).
//
// A row that can move has data-drag ("file" or "group") and data-id. A drop
// target has data-drop: a group id, or "" for the top level.

export const LONG_PRESS_MS = 500
// A finger that moves more than this before the long press ends scrolls.
const PRESS_SLOP_PX = 8
// A mouse that moves more than this starts a drag.
const MOUSE_START_PX = 6
// Near the top or the bottom of the list, a drag scrolls the list.
const EDGE_PX = 40
const EDGE_STEP_PX = 12

export interface DragItem {
  kind: ItemKind
  id: string
  name: string
}

export interface DragHost {
  // The scroll box of the list.
  root: HTMLElement
  canMove(item: DragItem, target: string | null): boolean
  move(item: DragItem, target: string | null): void
  // A place in a level: before the row `beforeId` of the same kind, or at the end when null.
  canPlace(item: DragItem, parentId: string | null, beforeId: string | null): boolean
  place(item: DragItem, parentId: string | null, beforeId: string | null): void
  // A drag starts or ends. The list shows or hides the "Top level" target.
  dragging(on: boolean): void
}

interface Press {
  pointerId: number
  mouse: boolean
  x: number
  y: number
  row: HTMLElement
  item: DragItem
  timer: number
}

interface Drag {
  pointerId: number
  item: DragItem
  ghost: HTMLElement
  row: HTMLElement
  // The line that shows the place of a drop between two rows.
  line: HTMLElement
  // Where a drop would go now.
  aim: Aim | null
}

function itemOf(row: HTMLElement): DragItem | null {
  const kind = row.dataset["drag"]
  const id = row.dataset["id"]
  if ((kind !== "file" && kind !== "group") || !id) return null
  return { kind, id, name: row.dataset["name"] ?? "" }
}

export class DragMove {
  private press: Press | null = null
  private drag: Drag | null = null
  private eatClick = false

  constructor(private readonly host: DragHost) {
    const root = host.root
    root.addEventListener("pointerdown", (e) => this.onDown(e))
    window.addEventListener("pointermove", (e) => this.onMove(e))
    window.addEventListener("pointerup", (e) => this.onUp(e))
    window.addEventListener("pointercancel", (e) => this.onCancel(e))
    // WHY: during a drag the finger must move the row, not scroll the list.
    root.addEventListener(
      "touchmove",
      (e) => {
        if (this.drag) e.preventDefault()
      },
      { passive: false },
    )
    // WHY capture: the click after a drop must not open the PDF or the
    // group under the pointer, and a long press must not open a menu.
    root.addEventListener(
      "click",
      (e) => {
        if (!this.eatClick) return
        this.eatClick = false
        e.preventDefault()
        e.stopPropagation()
      },
      true,
    )
    root.addEventListener(
      "contextmenu",
      (e) => {
        if (this.drag || (this.press && !this.press.mouse)) {
          e.preventDefault()
          e.stopPropagation()
        }
      },
      true,
    )
  }

  private onDown(e: PointerEvent): void {
    if (this.press || this.drag) return
    const mouse = e.pointerType === "mouse"
    if (mouse && e.button !== 0) return
    const target = e.target as HTMLElement
    // The "..." button of a row keeps its own tap.
    if (target.closest(".row-menu")) return
    const row = target.closest<HTMLElement>("[data-drag]")
    const item = row ? itemOf(row) : null
    if (!row || !item) return
    const press: Press = { pointerId: e.pointerId, mouse, x: e.clientX, y: e.clientY, row, item, timer: 0 }
    if (!mouse) press.timer = window.setTimeout(() => this.start(press, press.x, press.y), LONG_PRESS_MS)
    this.press = press
  }

  private onMove(e: PointerEvent): void {
    const press = this.press
    if (press && e.pointerId === press.pointerId) {
      const moved = Math.hypot(e.clientX - press.x, e.clientY - press.y)
      if (press.mouse && moved > MOUSE_START_PX) this.start(press, e.clientX, e.clientY)
      else if (!press.mouse && moved > PRESS_SLOP_PX) this.clearPress()
      if (!this.drag) return
    }
    const drag = this.drag
    if (!drag || e.pointerId !== drag.pointerId) return
    e.preventDefault()
    this.place(drag, e.clientX, e.clientY)
  }

  private onUp(e: PointerEvent): void {
    if (this.press && e.pointerId === this.press.pointerId) this.clearPress()
    const drag = this.drag
    if (!drag || e.pointerId !== drag.pointerId) return
    this.place(drag, e.clientX, e.clientY)
    const aim = drag.aim
    this.end()
    // WHY a short time: the click comes right after the pointerup, or not
    // at all when the pointer ends on another element.
    this.eatClick = true
    window.setTimeout(() => (this.eatClick = false), 400)
    if (!aim) return
    if (aim.type === "line") this.host.place(drag.item, aim.parentId, aim.beforeId)
    else this.host.move(drag.item, aim.groupId)
  }

  private onCancel(e: PointerEvent): void {
    if (this.press && e.pointerId === this.press.pointerId) this.clearPress()
    if (this.drag && e.pointerId === this.drag.pointerId) this.end()
  }

  private clearPress(): void {
    if (this.press) clearTimeout(this.press.timer)
    this.press = null
  }

  private start(press: Press, x: number, y: number): void {
    this.clearPress()
    const ghost = el("div", "drag-ghost", press.item.name)
    document.body.append(ghost)
    press.row.classList.add("dragging")
    const line = el("div", "drop-line")
    line.hidden = true
    // WHY inside the list: the line scrolls with the rows. The list draws its rows in a child, so a
    // new draw of the rows during a drag keeps the line.
    this.host.root.append(line)
    this.drag = { pointerId: press.pointerId, item: press.item, ghost, row: press.row, line, aim: null }
    this.host.dragging(true)
    this.place(this.drag, x, y)
  }

  private place(drag: Drag, x: number, y: number): void {
    drag.ghost.style.left = `${x + 12}px`
    drag.ghost.style.top = `${y + 12}px`
    const box = this.host.root.getBoundingClientRect()
    if (y < box.top + EDGE_PX) this.host.root.scrollTop -= EDGE_STEP_PX
    else if (y > box.bottom - EDGE_PX) this.host.root.scrollTop += EDGE_STEP_PX
    this.show(drag, this.aim(drag.item, x, y))
  }

  // Where a drop at the pointer would go. The middle of a group row, a group row of a found list and
  // the "Top level" target drop into a group. The rows of the tree also give a line between two rows.
  private aim(item: DragItem, x: number, y: number): Aim | null {
    const under = document.elementFromPoint(x, y)
    const found = under instanceof Element ? under.closest<HTMLElement>("[data-drop]") : null
    // WHY data-parent: a row of the tree has it, and the place of the pointer on that row decides
    // between "into" and a line. Other targets keep the rule of before unit 4.13.
    if (found && found.dataset["parent"] === undefined) {
      const id = found.dataset["drop"]
      if (id === undefined) return null
      const group = id === "" ? null : id
      return this.host.canMove(item, group) ? { type: "into", element: found, groupId: group } : null
    }
    return aimAtLine(this.host.root, item.kind, x, y, {
      canPlace: (parentId, beforeId) => this.host.canPlace(item, parentId, beforeId),
      canMoveInto: (groupId) => this.host.canMove(item, groupId),
    })
  }

  private show(drag: Drag, aim: Aim | null): void {
    const before = drag.aim
    if (before?.type === "into" && !(aim?.type === "into" && aim.element === before.element)) before.element.classList.remove("drop")
    if (aim?.type === "into" && !(before?.type === "into" && before.element === aim.element)) aim.element.classList.add("drop")
    if (aim?.type === "line") {
      drag.line.hidden = false
      drag.line.style.top = `${aim.top}px`
      drag.line.style.left = `${aim.left}px`
      drag.line.style.width = `${aim.width}px`
    } else drag.line.hidden = true
    drag.aim = aim
  }

  private end(): void {
    const drag = this.drag
    if (!drag) return
    this.drag = null
    drag.ghost.remove()
    drag.line.remove()
    if (drag.aim?.type === "into") drag.aim.element.classList.remove("drop")
    drag.row.classList.remove("dragging")
    this.host.dragging(false)
  }
}
