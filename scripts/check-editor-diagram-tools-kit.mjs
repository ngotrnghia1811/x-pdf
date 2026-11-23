// Helpers of the diagram-tools check (unit 4.9). They read the page through the
// probe window.__xPdfDiagram (check-editor-diagrams.mjs) and make synthetic
// pointer input. Nothing here touches a real diagram or a real OpenChamber.

import { canvasBox, probe } from "./check-editor-diagrams.mjs"

// ---- The view and the scene -------------------------------------------------------

// The canvas box and the scroll and zoom of Excalidraw. A scene point (x, y) is at
// client (box.x + (x + scrollX) * zoom, box.y + (y + scrollY) * zoom).
export async function view(page) {
  const state = await probe(page, "d.state()")
  const box = await canvasBox(page)
  return { ...state, x: box.x, y: box.y, w: box.w, h: box.h }
}
export const client = (v, x, y) => [v.x + (x + v.scrollX) * v.zoom, v.y + (y + v.scrollY) * v.zoom]
export const clientPath = (v, points) => points.map(([x, y]) => client(v, x, y))

export const everything = (page) => probe(page, "d.elements()")
export const alive = async (page) => (await everything(page)).filter((e) => !e.isDeleted)
export const hands = async (page) => (await alive(page)).filter((e) => e.type === "freedraw")
export const byId = async (page, id) => (await everything(page)).find((e) => e.id === id)
export const selected = (page) => probe(page, "d.selected()")
export const excalidrawTool = (page, type) => probe(page, `d.excalidrawTool(${type ? JSON.stringify(type) : ""})`)

// Waits until the editor has no change left to settle (two frames and a short wait).
export const settle = (page, ms = 150) => page.evaluate((ms) => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, ms)))), ms)

// ---- Measure a line in pixels ----------------------------------------------------------

// WHY in the init script: the measure runs inside a stroke, before the pen goes up.
export const MEASURE_SCRIPT = () => {
  // The thickness in CSS px of a horizontal line, at some x positions, by coverage.
  // `kind` is "static" (the saved line on the canvas of Excalidraw) or "layer" (the live line).
  window.__measure = (kind, y, xs, color, alpha) => {
    const canvas = document.querySelector(kind === "layer" ? ".diagram-view .diagram-hand-layer" : ".diagram-view canvas.static")
    const rect = canvas.getBoundingClientRect()
    const scale = canvas.width / rect.width
    const context = canvas.getContext("2d")
    const hex = color.replace("#", "")
    const line = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16))
    // WHY the line color only (unit 4.10 line 3): the old sum counted every non-white pixel
    // within 30 px of the line. At another window size the box lines and the fills of the
    // test scene came into that window (22.8 px against 6.3 px at 1024 x 736). A pixel of
    // the line lies on the ramp from white to the line color, so it is white plus a share
    // `t` of the way to the color. A pixel that is off that ramp (a dark box line, a pale
    // blue fill) counts for nothing.
    const away = line.map((c) => (255 - c) * alpha)
    const norm = away.reduce((sum, c) => sum + c * c, 0) || 1
    const RAMP_TOLERANCE = 8
    const half = Math.round(30 * scale)
    return xs.map((x) => {
      const px = Math.round((x - rect.left) * scale)
      const cy = Math.round((y - rect.top) * scale)
      const data = context.getImageData(px, Math.max(0, cy - half), 1, half * 2 + 1).data
      let sum = 0
      for (let i = 0; i < data.length; i += 4) {
        if (kind === "layer") {
          sum += data[i + 3] / 255 / alpha
          continue
        }
        const d = [255 - data[i], 255 - data[i + 1], 255 - data[i + 2]]
        const t = (d[0] * away[0] + d[1] * away[1] + d[2] * away[2]) / norm
        if (t <= 0) continue
        const off = Math.hypot(d[0] - t * away[0], d[1] - t * away[1], d[2] - t * away[2])
        if (off <= RAMP_TOLERANCE) sum += Math.min(1, t)
      }
      return sum / scale
    })
  }
}

export const measure = (page, kind, y, xs, color, alpha = 1) => page.evaluate(({ kind, y, xs, color, alpha }) => window.__measure(kind, y, xs, color, alpha), { kind, y, xs, color, alpha })

// ---- Pointer input with a hold -------------------------------------------------------------

// A stroke with a pause. `startHoldMs` waits after the pen down (hold to grow).
// `endHoldMs` waits before the pen up (hold to shape). `measureAt` reads the live
// layer before the pen goes up: { y, xs, color, alpha }.
export async function strokeHold(page, points, { pointerType = "pen", pointerId = 7, stepMs = 8, startHoldMs = 0, endHoldMs = 0, measureAt = null } = {}) {
  return page.evaluate(
    async ({ points, pointerType, pointerId, stepMs, startHoldMs, endHoldMs, measureAt }) => {
      const canvas = document.querySelector(".diagram-view canvas.interactive")
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
      const frames = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      const fire = (type, [x, y]) => canvas.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, pointerId, pointerType, isPrimary: true, clientX: x, clientY: y, width: 1, height: 1, button: 0, buttons: type === "pointerup" ? 0 : 1, pressure: type === "pointerup" ? 0 : 0.5 }))
      fire("pointerdown", points[0])
      if (startHoldMs) await wait(startHoldMs)
      for (const point of points.slice(1)) {
        await wait(stepMs)
        fire("pointermove", point)
      }
      await frames()
      let live = null
      if (measureAt) live = window.__measure("layer", measureAt.y, measureAt.xs, measureAt.color, measureAt.alpha ?? 1)
      if (endHoldMs) await wait(endHoldMs)
      fire("pointerup", points[points.length - 1])
      await frames()
      return live
    },
    { points, pointerType, pointerId, stepMs, startHoldMs, endHoldMs, measureAt },
  )
}

// A pen down and moves that stay down. Release with `release`.
export async function pressDown(page, points, { pointerType = "pen", pointerId = 7, stepMs = 8 } = {}) {
  await page.evaluate(
    async ({ points, pointerType, pointerId, stepMs }) => {
      const canvas = document.querySelector(".diagram-view canvas.interactive")
      const fire = (type, [x, y]) => canvas.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, pointerId, pointerType, isPrimary: true, clientX: x, clientY: y, width: 1, height: 1, button: 0, buttons: type === "pointerup" ? 0 : 1, pressure: type === "pointerup" ? 0 : 0.5 }))
      fire("pointerdown", points[0])
      for (const point of points.slice(1)) {
        await new Promise((resolve) => setTimeout(resolve, stepMs))
        fire("pointermove", point)
      }
      window.__release = () => fire("pointerup", points[points.length - 1])
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    },
    { points, pointerType, pointerId, stepMs },
  )
}
// Contacts in the order of Safari on an iPad: each pointer event of a contact is
// followed by its touch event. WHY: Excalidraw reads the touch events for its
// double tap, which opens a text box. Pointer events alone never show that.
// A contact is { kind: "pen" | "touch", paths: [[client point, ...], one per finger] }.
// `gapMs` is the time between the up of one contact and the down of the next.
export async function ipadContacts(page, contacts, { gapMs = 60, stepMs = 8 } = {}) {
  await page.evaluate(
    async ({ contacts, gapMs, stepMs }) => {
      const canvas = document.querySelector(".diagram-view canvas.interactive")
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
      const touchOf = (id, [x, y], kind) => ({ identifier: id, target: canvas, clientX: x, clientY: y, pageX: x, pageY: y, screenX: x, screenY: y, radiusX: 1, radiusY: 1, rotationAngle: 0, force: 0, touchType: kind === "pen" ? "stylus" : "direct" })
      const fireTouch = (type, active, changed) => {
        const event = new Event(type, { bubbles: true, cancelable: true, composed: true })
        Object.defineProperty(event, "touches", { value: active })
        Object.defineProperty(event, "targetTouches", { value: active })
        Object.defineProperty(event, "changedTouches", { value: changed })
        canvas.dispatchEvent(event)
      }
      const firePointer = (type, id, [x, y], kind, primary) =>
        canvas.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, pointerId: id, pointerType: kind, isPrimary: primary, clientX: x, clientY: y, width: 1, height: 1, button: 0, buttons: type === "pointerup" ? 0 : 1, pressure: type === "pointerup" ? 0 : 0.5 }))
      let nextId = 300
      for (const [n, contact] of contacts.entries()) {
        if (n > 0) await wait(gapMs)
        const ids = contact.paths.map(() => (nextId += 1))
        const down = []
        contact.paths.forEach((path, i) => {
          firePointer("pointerdown", ids[i], path[0], contact.kind, i === 0)
          const touch = touchOf(ids[i], path[0], contact.kind)
          down.push(touch)
          fireTouch("touchstart", [...down], [touch])
        })
        const steps = Math.max(...contact.paths.map((path) => path.length))
        for (let k = 1; k < steps; k++) {
          await wait(stepMs)
          contact.paths.forEach((path, i) => {
            if (k >= path.length) return
            firePointer("pointermove", ids[i], path[k], contact.kind, i === 0)
            down[i] = touchOf(ids[i], path[k], contact.kind)
            fireTouch("touchmove", [...down], [down[i]])
          })
        }
        const left = [...down]
        contact.paths.forEach((path, i) => {
          firePointer("pointerup", ids[i], path[path.length - 1], contact.kind, i === 0)
          const touch = left.shift()
          fireTouch("touchend", [...left], [touch])
        })
      }
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    },
    { contacts, gapMs, stepMs },
  )
}

// True when Excalidraw shows its text box (the editor of a text element).
export const textBoxOpen = (page) => page.evaluate(() => document.querySelector(".diagram-view .excalidraw-wysiwyg") !== null)

export const release = (page) => page.evaluate(() => new Promise((resolve) => (window.__release(), requestAnimationFrame(() => requestAnimationFrame(resolve)))))

// ---- Pixels of a screenshot -------------------------------------------------------------------

// The color at a client point of a screenshot. WHY the page decodes the PNG: the check has no PNG library.
export async function pixelAt(page, buffer, x, y, dpr = 1) {
  return page.evaluate(
    async ({ base64, x, y, dpr }) => {
      const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))
      const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }))
      const canvas = document.createElement("canvas")
      canvas.width = bitmap.width
      canvas.height = bitmap.height
      const context = canvas.getContext("2d")
      context.drawImage(bitmap, 0, 0)
      const data = context.getImageData(Math.round(x * dpr), Math.round(y * dpr), 1, 1).data
      return [data[0], data[1], data[2]]
    },
    { base64: buffer.toString("base64"), x, y, dpr },
  )
}

// ---- The toolbar ---------------------------------------------------------------------------------

export const pinColors = (page) => page.$$eval(".diagram-view .view-bar .pin, .diagram-view .floating-toolbar .pin", (pins) => pins.filter((pin) => pin.getBoundingClientRect().width > 0).map((pin) => pin.dataset.color))
export async function pickPin(page, index) {
  const colors = await pinColors(page)
  const color = colors[index]
  await page.locator(`.diagram-view .pin[data-color="${color}"]:visible`).first().click()
  return color
}
export async function pickTool(page, tool) {
  await page.locator(`.diagram-view [data-tool="${tool}"]:visible`).first().click()
  await page.waitForFunction((tool) => document.querySelector(".diagram-editor")?.dataset.hand === tool, tool, { timeout: 5000 })
}
// The slider takes the whole range with a click at one end.
export async function sizeEnd(page, end) {
  const slider = page.locator('.diagram-view [data-action="size"]:visible').first()
  const box = await slider.boundingBox()
  await slider.click({ position: { x: end === "max" ? box.width - 1 : 1, y: box.height / 2 } })
}
export const sizeValue = (page) => page.locator('.diagram-view [data-action="size"]:visible').first().getAttribute("data-value")

// The pairs of parts of the two top bars and Excalidraw that cover each other.
export function overlaps(page) {
  return page.evaluate(() => {
    const rect = (selector) => [...document.querySelectorAll(selector)].filter((e) => !e.hidden && e.getBoundingClientRect().width > 0 && e.getBoundingClientRect().height > 0).map((e) => ({ selector, ...e.getBoundingClientRect().toJSON() }))
    const ours = [...rect(".diagram-view .diagram-bar"), ...rect(".diagram-view .view-bar"), ...rect(".diagram-view .floating-toolbar")]
    const theirs = [...rect(".diagram-view .App-menu_top__left"), ...rect(".diagram-view .shapes-section")]
    const hit = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top
    return { ours: ours.map((r) => `${r.selector} ${Math.round(r.top)}-${Math.round(r.bottom)}`), theirs: theirs.map((r) => `${r.selector} ${Math.round(r.top)}-${Math.round(r.bottom)}`), hits: ours.flatMap((a) => theirs.filter((b) => hit(a, b)).map((b) => `${a.selector} covers ${b.selector}`)) }
  })
}
