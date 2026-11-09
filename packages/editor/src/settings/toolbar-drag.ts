import { TOOLBAR_PARTS, moveToolbarButton, type ToolbarOrder, type ToolbarPart } from "../app/toolbar-order"
import type { ToolbarButtonId } from "../app/toolbar-buttons"

export function attachToolbarDrag(body: HTMLElement, get: () => ToolbarOrder, set: (order: ToolbarOrder) => void): () => void {
  let press: { id: ToolbarButtonId; pointer: number; x: number; y: number; startX: number; startY: number; mouse: boolean; armed: boolean; dragging: boolean; row: HTMLElement } | null = null
  let target: { part: ToolbarPart; slot: number } | null = null
  let timer = 0
  let frame = 0
  const line = document.createElement("div")
  line.className = "toolbar-drop-line"
  const holdScroll = (event: TouchEvent): void => { if (event.cancelable) event.preventDefault() }
  const finish = (): void => {
    window.clearTimeout(timer)
    cancelAnimationFrame(frame)
    press?.row.classList.remove("armed", "dragging")
    press = null
    target = null
    line.remove()
    window.removeEventListener("pointermove", move)
    window.removeEventListener("pointerup", up)
    window.removeEventListener("pointercancel", finish)
    window.removeEventListener("touchmove", holdScroll)
  }
  const locate = (): void => {
    if (!press?.dragging) return
    const under = document.elementFromPoint(press.x, press.y)
    const group = under?.closest<HTMLElement>("[data-toolbar-part]")
    if (!group || !body.contains(group)) return
    const part = group.dataset["toolbarPart"] as ToolbarPart
    if (!TOOLBAR_PARTS.includes(part)) return
    const rows = [...group.querySelectorAll<HTMLElement>("[data-toolbar-id]")].filter((row) => row !== press?.row)
    const row = under?.closest<HTMLElement>("[data-toolbar-id]")
    const index = rows.indexOf(row as HTMLElement)
    const after = row ? press.y > row.getBoundingClientRect().top + row.getBoundingClientRect().height / 2 : true
    const slot = index < 0 ? rows.length : index + (after ? 1 : 0)
    target = { part, slot }
    if (row && row !== press.row) {
      if (after) row.after(line)
      else row.before(line)
    } else group.querySelector(".toolbar-part-rows")?.append(line)
  }
  const tick = (): void => {
    if (!press?.dragging) return
    const pane = body.closest<HTMLElement>(".settings-pane")
    if (pane) {
      const box = pane.getBoundingClientRect()
      if (press.y < box.top + 40) pane.scrollTop -= 12
      else if (press.y > box.bottom - 40) pane.scrollTop += 12
    }
    locate()
    frame = requestAnimationFrame(tick)
  }
  function move(event: PointerEvent): void {
    if (!press || event.pointerId !== press.pointer) return
    press.x = event.clientX
    press.y = event.clientY
    const distance = Math.hypot(press.x - press.startX, press.y - press.startY)
    if (!press.armed && !press.mouse && distance > 8) return finish()
    if (!press.dragging && (press.mouse || press.armed) && distance > 6) {
      press.dragging = true
      press.row.classList.add("dragging")
      tick()
    }
    if (press.dragging) { event.preventDefault(); locate() }
  }
  function up(event: PointerEvent): void {
    if (!press || event.pointerId !== press.pointer) return
    const id = press.id
    const drop = press.dragging ? target : null
    finish()
    if (drop) set(moveToolbarButton(get(), id, drop.part, drop.slot))
  }
  const down = (event: PointerEvent): void => {
    if (event.button !== 0 || press) return
    const handle = (event.target as Element).closest("[data-toolbar-grip]")
    const row = handle?.closest<HTMLElement>("[data-toolbar-id]")
    if (!row || !body.contains(row)) return
    press = { id: row.dataset["toolbarId"] as ToolbarButtonId, row, pointer: event.pointerId, x: event.clientX, y: event.clientY, startX: event.clientX, startY: event.clientY, mouse: event.pointerType === "mouse", armed: false, dragging: false }
    if (press.mouse) event.preventDefault()
    else timer = window.setTimeout(() => {
      if (!press) return
      press.armed = true
      press.row.classList.add("armed")
      window.addEventListener("touchmove", holdScroll, { passive: false })
    }, 500)
    window.addEventListener("pointermove", move, { passive: false })
    window.addEventListener("pointerup", up)
    window.addEventListener("pointercancel", finish)
  }
  function context(event: Event): void { if ((event.target as Element).closest("[data-toolbar-grip]")) event.preventDefault() }
  body.addEventListener("pointerdown", down)
  body.addEventListener("contextmenu", context)
  return () => { finish(); body.removeEventListener("pointerdown", down); body.removeEventListener("contextmenu", context) }
}
