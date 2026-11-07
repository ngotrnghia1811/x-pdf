import { LONG_PRESS_MS } from "../list/list-drag"

// Drag to reorder the pages in the Pages tab, and the long press menu.
//
// - A finger or a stylus: press and hold for half a second, then drag. A
//   normal swipe scrolls the tab. A hold with no move opens the page menu.
// - A mouse: drag after a move of a few pixels. A right click opens the menu.
// The drop place shows as a line between two pages.
//
// WHY a new module and not DragMove of list/list-drag.ts: that one moves rows
// of the file list into groups. Here a page moves between two pages.
// The thresholds are the same, so the file list and the page list feel alike.

const PRESS_SLOP_PX = 8
const MOUSE_START_PX = 6
const EDGE_PX = 40
const EDGE_STEP_PX = 12

export interface PageDragHost {
  // The box that holds the items. Each item has data-page-id.
  list: HTMLElement
  // The box that scrolls.
  scrollBox: HTMLElement
  // False when Lock is on. The menu still opens.
  canMove(): boolean
  // `slot` counts the places among the other pages: 0 is the first place.
  onMove(id: string, slot: number): void
  onMenu(id: string, anchor: DOMRect): void
}

interface Press {
  id: string
  el: HTMLElement
  pointerId: number
  touch: boolean
  startX: number
  startY: number
  x: number
  y: number
  phase: "pressed" | "armed" | "dragging"
  timer: number
  frame: number
}

interface Target {
  id: string
  after: boolean
}

export function attachPageDrag(host: PageDragHost): () => void {
  let press: Press | null = null
  let target: Target | null = null
  let line: HTMLElement | null = null

  const items = (): HTMLElement[] => [...host.list.querySelectorAll<HTMLElement>("[data-page-id]")]

  const holdScroll = (event: TouchEvent): void => {
    if (event.cancelable) event.preventDefault()
  }

  function finish(): void {
    if (!press) return
    window.clearTimeout(press.timer)
    cancelAnimationFrame(press.frame)
    press.el.classList.remove("armed", "dragging")
    line?.remove()
    line = null
    target = null
    window.removeEventListener("pointermove", onMove)
    window.removeEventListener("pointerup", onUp)
    window.removeEventListener("pointercancel", onCancel)
    window.removeEventListener("touchmove", holdScroll)
    press = null
  }

  function arm(): void {
    if (!press || press.phase !== "pressed") return
    press.phase = "armed"
    press.el.classList.add("armed")
    // WHY: the swipe must not scroll the tab after the hold.
    window.addEventListener("touchmove", holdScroll, { passive: false })
  }

  function startDrag(): void {
    if (!press) return
    press.phase = "dragging"
    press.el.classList.remove("armed")
    press.el.classList.add("dragging")
    line = document.createElement("div")
    line.className = "drop-line"
    const tick = (): void => {
      if (!press || press.phase !== "dragging") return
      const box = host.scrollBox.getBoundingClientRect()
      if (press.y < box.top + EDGE_PX) host.scrollBox.scrollTop -= EDGE_STEP_PX
      else if (press.y > box.bottom - EDGE_PX) host.scrollBox.scrollTop += EDGE_STEP_PX
      updateTarget()
      press.frame = requestAnimationFrame(tick)
    }
    press.frame = requestAnimationFrame(tick)
  }

  function updateTarget(): void {
    if (!press || !line) return
    const under = document.elementFromPoint(press.x, press.y)
    const item = under?.closest<HTMLElement>("[data-page-id]")
    if (!item || !host.list.contains(item)) return
    if (item === press.el) {
      target = null
      line.remove()
      return
    }
    const rect = item.getBoundingClientRect()
    const after = press.y > rect.top + rect.height / 2
    target = { id: item.dataset["pageId"] as string, after }
    if (after) item.after(line)
    else item.before(line)
  }

  function onMove(event: PointerEvent): void {
    if (!press || event.pointerId !== press.pointerId) return
    press.x = event.clientX
    press.y = event.clientY
    const distance = Math.hypot(press.x - press.startX, press.y - press.startY)
    if (press.phase === "pressed") {
      if (press.touch && distance > PRESS_SLOP_PX) finish()
      else if (!press.touch && distance > MOUSE_START_PX && host.canMove()) startDrag()
      return
    }
    if (press.phase === "armed") {
      // WHY finish with Lock on: a move after the hold is a try to drag, not a
      // request for the menu.
      if (distance > PRESS_SLOP_PX) {
        if (host.canMove()) startDrag()
        else finish()
      }
      return
    }
    updateTarget()
  }

  function onUp(event: PointerEvent): void {
    if (!press || event.pointerId !== press.pointerId) return
    const done = press
    const drop = target
    const was = done.phase
    const ids = items().map((item) => item.dataset["pageId"] as string)
    finish()
    if (was === "pressed") return
    // WHY: the click after a drag or a hold must not go to the page.
    const eat = (click: Event): void => {
      click.stopPropagation()
      click.preventDefault()
    }
    host.list.addEventListener("click", eat, { capture: true, once: true })
    window.setTimeout(() => host.list.removeEventListener("click", eat, true), 400)
    if (was === "dragging") {
      if (drop) {
        const others = ids.filter((id) => id !== done.id)
        host.onMove(done.id, others.indexOf(drop.id) + (drop.after ? 1 : 0))
      }
    } else {
      host.onMenu(done.id, done.el.getBoundingClientRect())
    }
  }

  function onCancel(event: PointerEvent): void {
    if (press && event.pointerId === press.pointerId) finish()
  }

  const onDown = (event: PointerEvent): void => {
    if (press || event.button !== 0 || !event.isPrimary) return
    const source = event.target as Element
    const el = source.closest<HTMLElement>("[data-page-id]")
    if (!el || source.closest("button")) return
    const touch = event.pointerType !== "mouse"
    press = {
      id: el.dataset["pageId"] as string,
      el,
      pointerId: event.pointerId,
      touch,
      startX: event.clientX,
      startY: event.clientY,
      x: event.clientX,
      y: event.clientY,
      phase: "pressed",
      timer: touch ? window.setTimeout(arm, LONG_PRESS_MS) : 0,
      frame: 0,
    }
    window.addEventListener("pointermove", onMove)
    window.addEventListener("pointerup", onUp)
    window.addEventListener("pointercancel", onCancel)
  }

  // A right click on the Macs. WHY also for a touch: Safari can send it after a hold.
  const onContext = (event: MouseEvent): void => {
    const item = (event.target as Element).closest<HTMLElement>("[data-page-id]")
    if (!item) return
    event.preventDefault()
    if (press?.phase === "armed" || press?.phase === "dragging") return
    host.onMenu(item.dataset["pageId"] as string, item.getBoundingClientRect())
  }

  host.list.addEventListener("pointerdown", onDown)
  host.list.addEventListener("contextmenu", onContext)
  return () => {
    finish()
    host.list.removeEventListener("pointerdown", onDown)
    host.list.removeEventListener("contextmenu", onContext)
  }
}
