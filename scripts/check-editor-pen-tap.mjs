// Pen taps and pen drags on a button, for the checks of unit 4.10 (Q-A 2:8.3).
// All input is synthetic Pointer Events of type "pen". With `stylusTouch` each pointer
// event also gets its touch event, as Safari on an iPad sends it, and the Touch has
// touchType "stylus".
//
// WHY elementFromPoint: a real touch goes to the top element at its point. A button that
// another part covers then gets no tap. The tap here goes to that top element, and the
// answer says when it is not the wanted button.

// With `click: false` the tap sends NO click after the pen up. This is the case that unit 4.11
// must serve: an iPad stylus tap that gets no click (Q-A 2:10.2 line 3). With `click: true` the
// click comes at the same point after the pen up, and the page must run the button once.
export function penTap(page, selector, { stylusTouch = false, pointerId = 700, holdMs = 40, index = 0, click = true } = {}) {
  return page.evaluate(
    async ({ selector, stylusTouch, pointerId, holdMs, index, click }) => {
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
      const shown = [...document.querySelectorAll(selector)].filter((el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden")
      const wanted = shown[index]
      if (!wanted) return { found: false, covered: false }
      const box = wanted.getBoundingClientRect()
      const x = box.left + box.width / 2
      const y = box.top + box.height / 2
      const top = document.elementFromPoint(x, y)
      const covered = !top || !(wanted === top || wanted.contains(top))
      const target = top ?? wanted
      const pointer = (type) => new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, pointerId, pointerType: "pen", isPrimary: true, clientX: x, clientY: y, width: 0.5, height: 0.5, button: 0, buttons: type === "pointerup" ? 0 : 1, pressure: type === "pointerup" ? 0 : 0.5 })
      const touch = (type) => {
        const contact = { identifier: pointerId, target, clientX: x, clientY: y, pageX: x, pageY: y, screenX: x, screenY: y, radiusX: 0.5, radiusY: 0.5, rotationAngle: 0, force: 0, touchType: "stylus" }
        const event = new Event(type, { bubbles: true, cancelable: true, composed: true })
        const active = type === "touchend" ? [] : [contact]
        Object.defineProperty(event, "touches", { value: active })
        Object.defineProperty(event, "targetTouches", { value: active })
        Object.defineProperty(event, "changedTouches", { value: [contact] })
        target.dispatchEvent(event)
      }
      target.dispatchEvent(pointer("pointerdown"))
      if (stylusTouch) touch("touchstart")
      await wait(holdMs)
      target.dispatchEvent(pointer("pointerup"))
      if (stylusTouch) touch("touchend")
      // WHY a click: Safari sends a click after a pen tap. A synthetic pointer sequence does not.
      if (click) target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, detail: 1, button: 0 }))
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      return { found: true, covered }
    },
    { selector, stylusTouch, pointerId, holdMs, index, click },
  )
}

// A pen that goes down on the grip, moves by (dx, dy) in steps and goes up.
export function penDrag(page, selector, dx, dy, { stylusTouch = false, pointerId = 710, steps = 6 } = {}) {
  return page.evaluate(
    async ({ selector, dx, dy, stylusTouch, pointerId, steps }) => {
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
      const grip = [...document.querySelectorAll(selector)].find((el) => el.getClientRects().length > 0)
      if (!grip) return { found: false }
      const box = grip.getBoundingClientRect()
      const x0 = box.left + box.width / 2
      const y0 = box.top + box.height / 2
      const top = document.elementFromPoint(x0, y0)
      const target = top && (grip === top || grip.contains(top)) ? top : grip
      const pointer = (type, x, y) => new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, pointerId, pointerType: "pen", isPrimary: true, clientX: x, clientY: y, width: 0.5, height: 0.5, button: 0, buttons: type === "pointerup" ? 0 : 1, pressure: type === "pointerup" ? 0 : 0.5 })
      const touch = (type, x, y) => {
        const contact = { identifier: pointerId, target, clientX: x, clientY: y, pageX: x, pageY: y, screenX: x, screenY: y, radiusX: 0.5, radiusY: 0.5, rotationAngle: 0, force: 0, touchType: "stylus" }
        const event = new Event(type, { bubbles: true, cancelable: true, composed: true })
        const active = type === "touchend" ? [] : [contact]
        Object.defineProperty(event, "touches", { value: active })
        Object.defineProperty(event, "targetTouches", { value: active })
        Object.defineProperty(event, "changedTouches", { value: [contact] })
        target.dispatchEvent(event)
      }
      target.dispatchEvent(pointer("pointerdown", x0, y0))
      if (stylusTouch) touch("touchstart", x0, y0)
      for (let i = 1; i <= steps; i++) {
        await wait(12)
        const x = x0 + (dx * i) / steps
        const y = y0 + (dy * i) / steps
        // WHY the grip: a synthetic pointer has no capture, so the move goes to the grip itself.
        grip.dispatchEvent(pointer("pointermove", x, y))
        if (stylusTouch) touch("touchmove", x, y)
      }
      grip.dispatchEvent(pointer("pointerup", x0 + dx, y0 + dy))
      if (stylusTouch) touch("touchend", x0 + dx, y0 + dy)
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      return { found: true }
    },
    { selector, dx, dy, stylusTouch, pointerId, steps },
  )
}
