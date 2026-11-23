// Helpers for the zoom steps of unit 4.10 (line 7, Q-A 2:8.7): where the view is, a wheel zoom, and
// a touch pan with one or two fingers. All input is synthetic Pointer Events and wheel events.

// The page at the top of the view and the spot in it, from the page elements. This is what
// `position()` of page-column.ts reads from its layout.
export const placeOf = (page) =>
  page.evaluate(() => {
    const scroller = document.querySelector(".scroller")
    const top = scroller.getBoundingClientRect().top
    for (const node of document.querySelectorAll(".page[data-page]")) {
      const rect = node.getBoundingClientRect()
      if (rect.bottom > top + 0.5) return { page: Number(node.dataset.page), spot: Math.min(1, Math.max(0, (top - rect.top) / rect.height)), scrollTop: scroller.scrollTop, zoom: Number(document.querySelector(".pdf-view").dataset.zoom) }
    }
    return { page: 0, spot: 0, scrollTop: scroller.scrollTop, zoom: Number(document.querySelector(".pdf-view").dataset.zoom) }
  })

// The distance between the tops of two pages, in px, at the zoom of now.
export const pageStep = (page) =>
  page.evaluate(() => document.querySelector('.page[data-page="2"]').getBoundingClientRect().top - document.querySelector('.page[data-page="1"]').getBoundingClientRect().top)

// A zoom by ctrl and wheel, like a trackpad pinch. It ends 200 ms later (view-input.ts onWheel).
export async function wheelZoom(page, deltaY) {
  await page.evaluate((deltaY) => {
    const scroller = document.querySelector(".scroller")
    const box = scroller.getBoundingClientRect()
    scroller.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, ctrlKey: true, deltaY, clientX: box.left + box.width / 2, clientY: box.top + box.height / 2 }))
  }, deltaY)
  await page.waitForTimeout(900)
}

// A pan with `fingers` touches that move together by `dy` px in each of `steps` steps. The fingers
// stay at the same distance, so a pan of two fingers never reaches the 8 percent that starts the
// zoom. The lifts come `liftGap` ms apart, the way two fingers come off the glass. The call
// returns the scroll top at the last lift and after `wait` ms.
export async function touchPan(page, { fingers = 2, dy = -14, steps = 8, stepMs = 16, liftGap = 6, wait = 900 } = {}) {
  return page.evaluate(
    async ({ fingers, dy, steps, stepMs, liftGap, wait }) => {
      const scroller = document.querySelector(".scroller")
      const box = scroller.getBoundingClientRect()
      const cx = box.left + box.width / 2
      const cy = box.top + box.height * 0.7
      const ids = Array.from({ length: fingers }, (_, i) => 960 + i)
      const x = (i) => cx + (i - (fingers - 1) / 2) * 160
      const fire = (type, id, px, py) => scroller.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: id, pointerType: "touch", clientX: px, clientY: py, width: 50, height: 50, buttons: type === "pointerup" ? 0 : 1 }))
      const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
      const start = { top: scroller.scrollTop, zoom: document.querySelector(".pdf-view").dataset.zoom }
      ids.forEach((id, i) => fire("pointerdown", id, x(i), cy))
      for (let step = 1; step <= steps; step++) {
        await sleep(stepMs)
        ids.forEach((id, i) => fire("pointermove", id, x(i), cy + step * dy))
      }
      for (const [i, id] of ids.entries()) {
        if (i > 0) await sleep(liftGap)
        fire("pointerup", id, x(i), cy + steps * dy)
      }
      const lift = scroller.scrollTop
      await sleep(wait)
      return { start, lift, after: scroller.scrollTop, zoom: document.querySelector(".pdf-view").dataset.zoom }
    },
    { fingers, dy, steps, stepMs, liftGap, wait },
  )
}
