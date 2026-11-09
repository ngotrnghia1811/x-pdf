// The dashed box, the corner handles, the move handle and the small menu of
// the lasso. All positions are in CSS pixels of the stage.
//
// WHY real buttons in the menu: a tap with a finger, the stylus or the mouse
// then works the same. The menu sits beside the scroller in the stage, so a
// tap on it never reaches the pen input of the pages.
//
// WHY the move handle is a real element too (Q-A 19.2 line 6): a finger never
// draws, so only a real element lets a finger drag the selection. The element
// also takes the press of the stylus and the mouse, and the pen input of the
// pages never sees it.

export interface ScreenRect {
  left: number
  top: number
  width: number
  height: number
}

export interface MenuSize {
  width: number
  height: number
}

// The space between the box and the menu, in CSS pixels.
const MENU_GAP = 8
const EDGE_GAP = 4

// The touch target of the move handle (CSS pixels). WHY 44: the size of a
// finger target on the iPads (Q-A 19.2 line 6). The visible circle is 20 px.
export const HANDLE_TARGET = 44

// The distance of the middle of the move handle from the top right corner of
// the box, on each axis. WHY 28: the circle then lies outside the box and
// clear of the corner handle, which has a reach of 24 px.
const HANDLE_OFFSET = 28

// The width at the left and at the right of the stage that a panel covers.
// WHY: below 900 px a panel lies over the page, and a menu under it cannot be tapped.
export interface Covered {
  left: number
  right: number
}

export const NOT_COVERED: Covered = { left: 0, right: 0 }

function intersects(a: ScreenRect, b: ScreenRect): boolean {
  return a.left < b.left + b.width && a.left + a.width > b.left && a.top < b.top + b.height && a.top + a.height > b.top
}

// The square of the move handle: outside the top right corner of the box.
// It stays inside the part of the stage that shows. At an edge it moves inward.
export function moveHandleSpot(rect: ScreenRect, stage: MenuSize, covered: Covered = NOT_COVERED): ScreenRect {
  const half = HANDLE_TARGET / 2
  const x = Math.min(stage.width - covered.right - half - EDGE_GAP, Math.max(covered.left + half + EDGE_GAP, rect.left + rect.width + HANDLE_OFFSET))
  const y = Math.min(stage.height - half - EDGE_GAP, Math.max(half + EDGE_GAP, rect.top - HANDLE_OFFSET))
  return { left: x - half, top: y - half, width: HANDLE_TARGET, height: HANDLE_TARGET }
}

// The top left corner of the menu: above the box, else below it, else inside
// the box near its top. The menu stays inside the part of the stage that shows in x.
// `avoid` is a square that the menu must not cover (the move handle). The menu
// then moves left of it, else below the box.
export function menuPosition(rect: ScreenRect, menu: MenuSize, stage: MenuSize, covered: Covered = NOT_COVERED, avoid?: ScreenRect): { left: number; top: number } {
  const centered = rect.left + rect.width / 2 - menu.width / 2
  const first = covered.left + EDGE_GAP
  const last = stage.width - covered.right - menu.width - EDGE_GAP
  const left = Math.max(first, Math.min(last, centered))
  const free = (x: number, y: number): boolean => !avoid || !intersects({ left: x, top: y, width: menu.width, height: menu.height }, avoid)
  const above = rect.top - menu.height - MENU_GAP
  if (above >= EDGE_GAP) {
    if (free(left, above)) return { left, top: above }
    const shifted = Math.max(first, Math.min(left, (avoid as ScreenRect).left - menu.width - EDGE_GAP))
    if (free(shifted, above)) return { left: shifted, top: above }
  }
  const below = rect.top + rect.height + MENU_GAP
  if (below + menu.height <= stage.height - EDGE_GAP && free(left, below)) return { left, top: below }
  return { left, top: Math.max(EDGE_GAP, Math.min(stage.height - menu.height - EDGE_GAP, rect.top + MENU_GAP)) }
}

export interface MenuActions {
  // The move handle: a press, a move, a release and a lost pointer.
  // grab returns false when the press starts nothing.
  grab(event: PointerEvent): boolean
  drag(event: PointerEvent): void
  drop(event: PointerEvent): void
  abort(): void
  color(hex: string): void
  duplicate(): void
  remove(): void
  screenshot(): void
  crop(): void
}

export interface MenuState {
  // A loop with no ink inside holds the Screenshot button only.
  inkSelected: boolean
  // The count of selected strokes. WHY: the browser checks read it.
  count: number
  // The pinned colors for the Color button.
  colors: string[]
  picture?: boolean
  canColor?: boolean
}

export class LassoOverlay {
  readonly element: HTMLElement
  private readonly box: HTMLElement
  private readonly menu: HTMLElement
  private readonly moveHandle: HTMLButtonElement
  private readonly colorRow: HTMLElement
  private readonly colorButton: HTMLButtonElement
  private readonly cropButton: HTMLButtonElement
  private readonly inkButtons: HTMLButtonElement[] = []
  private rect: ScreenRect | null = null

  constructor(
    private readonly actions: MenuActions,
    private readonly covered: () => Covered = () => NOT_COVERED,
  ) {
    this.element = document.createElement("div")
    this.element.className = "lasso-layer"
    this.element.hidden = true
    this.box = document.createElement("div")
    this.box.className = "lasso-box"
    for (const corner of ["nw", "ne", "se", "sw"]) {
      const handle = document.createElement("span")
      handle.className = "lasso-handle"
      handle.dataset["corner"] = corner
      this.box.append(handle)
    }
    this.moveHandle = this.makeMoveHandle()
    this.menu = document.createElement("div")
    this.menu.className = "lasso-menu"
    this.menu.setAttribute("role", "toolbar")
    this.menu.setAttribute("aria-label", "Selection")
    const row = document.createElement("div")
    row.className = "lasso-actions"
    this.colorButton = this.button("color", "Color", () => {
      this.colorRow.hidden = !this.colorRow.hidden
      this.placeMenu()
    })
    const duplicate = this.button("duplicate", "Duplicate", () => this.actions.duplicate())
    this.cropButton = this.button("crop", "Crop", () => this.actions.crop())
    const remove = this.button("delete", "Delete", () => this.actions.remove())
    remove.classList.add("danger")
    const screenshot = this.button("screenshot", "Screenshot", () => this.actions.screenshot())
    this.inkButtons.push(this.colorButton, duplicate, remove)
    row.append(this.colorButton, this.cropButton, duplicate, remove, screenshot)
    this.colorRow = document.createElement("div")
    this.colorRow.className = "lasso-colors"
    this.colorRow.hidden = true
    this.menu.append(row, this.colorRow)
    this.element.append(this.box, this.moveHandle, this.menu)
  }

  // The round knob outside the top right corner. A drag on it moves the selection.
  private makeMoveHandle(): HTMLButtonElement {
    const handle = document.createElement("button")
    handle.type = "button"
    handle.className = "lasso-move"
    handle.dataset["action"] = "lasso-move"
    handle.setAttribute("aria-label", "Move selection")
    handle.title = "Drag to move"
    let pointer: number | null = null
    handle.addEventListener("pointerdown", (event) => {
      if (pointer !== null || event.button !== 0) return
      event.preventDefault()
      event.stopPropagation()
      if (!this.actions.grab(event)) return
      pointer = event.pointerId
      try {
        handle.setPointerCapture(event.pointerId)
      } catch {
        // A synthetic event has no real pointer to capture.
      }
    })
    handle.addEventListener("pointermove", (event) => {
      if (event.pointerId !== pointer) return
      event.preventDefault()
      this.actions.drag(event)
    })
    handle.addEventListener("pointerup", (event) => {
      if (event.pointerId !== pointer) return
      pointer = null
      this.actions.drop(event)
    })
    const lost = (event: PointerEvent): void => {
      if (event.pointerId !== pointer) return
      pointer = null
      this.actions.abort()
    }
    handle.addEventListener("pointercancel", lost)
    handle.addEventListener("lostpointercapture", lost)
    return handle
  }

  private button(action: string, label: string, onTap: () => void): HTMLButtonElement {
    const button = document.createElement("button")
    button.type = "button"
    button.className = "lasso-button"
    button.dataset["action"] = `lasso-${action}`
    button.textContent = label
    button.addEventListener("click", () => {
      button.blur()
      onTap()
    })
    return button
  }

  get visible(): boolean {
    return !this.element.hidden
  }

  show(rect: ScreenRect, state: MenuState): void {
    this.element.hidden = false
    for (const button of this.inkButtons) button.hidden = !state.inkSelected
    this.moveHandle.hidden = !state.inkSelected
    this.cropButton.hidden = !state.picture
    if (state.canColor === false) this.colorButton.hidden = true
    this.box.dataset["ink"] = String(state.inkSelected)
    this.box.dataset["count"] = String(state.count)
    this.setColors(state.colors)
    this.colorRow.hidden = true
    this.place(rect)
  }

  hide(): void {
    this.element.hidden = true
    this.rect = null
    this.colorRow.hidden = true
  }

  // WHY the pins in the menu: the user picks the colors once, in the toolbar.
  private setColors(colors: string[]): void {
    this.colorRow.replaceChildren(
      ...colors.map((color) => {
        const swatch = document.createElement("button")
        swatch.type = "button"
        swatch.className = "lasso-swatch"
        swatch.dataset["action"] = "lasso-swatch"
        swatch.dataset["color"] = color
        swatch.style.setProperty("--swatch", color)
        swatch.title = color
        swatch.setAttribute("aria-label", `Color ${color}`)
        swatch.addEventListener("click", () => {
          swatch.blur()
          this.colorRow.hidden = true
          this.actions.color(color)
        })
        return swatch
      }),
    )
  }

  // Moves the box and the menu. Call it on each scroll, zoom and drag step.
  place(rect: ScreenRect): void {
    this.rect = rect
    this.box.style.left = `${rect.left}px`
    this.box.style.top = `${rect.top}px`
    this.box.style.width = `${rect.width}px`
    this.box.style.height = `${rect.height}px`
    this.placeHandle()
    this.placeMenu()
  }

  private placeHandle(): void {
    if (!this.rect) return
    const spot = moveHandleSpot(this.rect, { width: this.element.clientWidth, height: this.element.clientHeight }, this.covered())
    this.moveHandle.style.left = `${spot.left}px`
    this.moveHandle.style.top = `${spot.top}px`
  }

  private placeMenu(): void {
    if (!this.rect) return
    const stage = { width: this.element.clientWidth, height: this.element.clientHeight }
    const menu = { width: this.menu.offsetWidth, height: this.menu.offsetHeight }
    // WHY avoid the handle: a menu over the handle would hide it (Q-A 19.2 line 6).
    const spot = this.moveHandle.hidden ? undefined : moveHandleSpot(this.rect, stage, this.covered())
    const at = menuPosition(this.rect, menu, stage, this.covered(), spot)
    this.menu.style.left = `${at.left}px`
    this.menu.style.top = `${at.top}px`
  }
}
