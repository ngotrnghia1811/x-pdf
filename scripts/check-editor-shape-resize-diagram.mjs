// Steps 11c to 11h of the diagram tools check (unit 4.12, Q-A 2:12.4 line 3):
// the resize after hold to shape works in a diagram. The pen stays down after the
// snap and moves. The shape follows, and the lift makes one Excalidraw element.
// Nothing here touches a real diagram.

import { probe, sleep } from "./check-editor-diagrams.mjs"
import { alive, byId, client, clientPath, pickTool, release, settle, view } from "./check-editor-diagram-tools-kit.mjs"
import { bentSquare, goodSquare, installMissCatcher, openArc, parseMiss, waitMiss } from "./check-editor-shape-miss-kit.mjs"

const near = (a, b, tolerance) => Math.abs(a - b) <= tolerance
// A path with extra points between the corners, so the pen sends many points.
const dense = (corners, step = 12) => corners.flatMap(([x, y], i) => {
  if (i === 0) return [[x, y]]
  const [px, py] = corners[i - 1]
  const n = Math.max(1, Math.ceil(Math.hypot(x - px, y - py) / step))
  return Array.from({ length: n }, (_, k) => [px + ((x - px) * (k + 1)) / n, py + ((y - py) * (k + 1)) / n])
})
const circle = (cx, cy, r, steps = 64) => Array.from({ length: steps + 1 }, (_, i) => [cx + r * Math.cos((i / steps) * Math.PI * 2 - Math.PI / 2), cy + r * Math.sin((i / steps) * Math.PI * 2 - Math.PI / 2)])
const line = (x1, y1, x2, y2, count = 40) => Array.from({ length: count }, (_, i) => [x1 + ((x2 - x1) * i) / (count - 1), y1 + ((y2 - y1) * i) / (count - 1)])

// The pen goes down and follows the path. It stays down. Release with `release`.
async function down(page, points, { pointerType, pointerId }) {
  await page.evaluate(
    async ({ points, pointerType, pointerId }) => {
      const canvas = document.querySelector(".diagram-view canvas.interactive")
      const fire = (type, [x, y]) => canvas.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, pointerId, pointerType, isPrimary: true, clientX: x, clientY: y, width: 1, height: 1, button: 0, buttons: type === "pointerup" ? 0 : 1, pressure: type === "pointerup" ? 0 : 0.5 }))
      fire("pointerdown", points[0])
      for (const point of points.slice(1)) {
        await new Promise((resolve) => setTimeout(resolve, 8))
        fire("pointermove", point)
      }
      window.__release = () => fire("pointerup", points[points.length - 1])
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    },
    { points, pointerType, pointerId },
  )
}

// More moves with the pen still down.
async function moveOn(page, points, { pointerType, pointerId }) {
  await page.evaluate(
    async ({ points, pointerType, pointerId }) => {
      const canvas = document.querySelector(".diagram-view canvas.interactive")
      const fire = (type, [x, y]) => canvas.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, pointerId, pointerType, isPrimary: true, clientX: x, clientY: y, width: 1, height: 1, button: 0, buttons: type === "pointerup" ? 0 : 1, pressure: type === "pointerup" ? 0 : 0.5 }))
      for (const point of points) {
        await new Promise((resolve) => setTimeout(resolve, 8))
        fire("pointermove", point)
      }
      window.__release = () => fire("pointerup", points[points.length - 1])
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    },
    { points, pointerType, pointerId },
  )
}

// The box of the live shape on the hand layer, in scene units from the client box.
async function layerBox(page, v) {
  const box = await page.evaluate(() => {
    const canvas = document.querySelector(".diagram-view .diagram-hand-layer")
    const rect = canvas.getBoundingClientRect()
    const scale = canvas.width / rect.width
    const data = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data
    let left = canvas.width
    let top = canvas.height
    let right = -1
    let bottom = -1
    for (let y = 0; y < canvas.height; y++) {
      for (let x = 0; x < canvas.width; x++) {
        if (data[(y * canvas.width + x) * 4 + 3] < 100) continue
        if (x < left) left = x
        if (x > right) right = x
        if (y < top) top = y
        if (y > bottom) bottom = y
      }
    }
    if (right < 0) return null
    return { x: rect.left + left / scale, y: rect.top + top / scale, w: (right - left + 1) / scale, h: (bottom - top + 1) / scale }
  })
  if (!box) return null
  return { w: box.w / v.zoom, h: box.h / v.zoom }
}

// The elements of a type that are new and carry the mark of a pen shape.
const fresh = async (page, known, type) => (await alive(page)).filter((e) => e.type === type && !known.has(e.id) && e.customData?.xPdfPenShape === true)

// One shape: draw, hold, resize with the pen still down, lift. `next` gives the pen target in scene units.
async function oneShape({ a, name, expect, shot }, { label, type, path, pointer, next, steps, check }) {
  const known = new Set((await alive(a)).map((e) => e.id))
  const v = await view(a)
  const clientOf = (points) => clientPath(v, points)
  await down(a, clientOf(path), pointer)
  // WHY 900 ms: the hold timer is 500 ms. The shape snaps while the pen is down.
  await sleep(900)
  const snapped = await layerBox(a, v)
  const target = next(path.at(-1))
  await moveOn(a, clientOf(dense([path.at(-1), target], 10)), pointer)
  await settle(a, 200)
  const live = await layerBox(a, v)
  if (shot && steps?.shot) await shot(a, steps.shot)
  const beforeLift = (await fresh(a, known, type)).length
  await release(a)
  await settle(a, 300)
  const made = await fresh(a, known, type)
  const item = made[0]
  expect(made.length === 1 && beforeLift === 0, `${name}: ${label} one ${type} element comes at the lift and none before it`, `${beforeLift} before, ${made.length} after`)
  if (item) check({ item, live, snapped, v })
  await probe(a, "d.undo()")
  await settle(a, 300)
  const gone = item ? (await byId(a, item.id)).isDeleted === true : false
  expect(gone && (await fresh(a, known, type)).length === 0, `${name}: ${label} one undo removes the resized shape`)
}

export async function checkShapeResizeDiagram(ctx) {
  const { a, name, expect, shot } = ctx
  await pickTool(a, "pen")
  const pen = { pointerType: "pen", pointerId: 7 }
  const mouse = { pointerType: "mouse", pointerId: 1 }
  const toward = (center, factor) => ([x, y]) => [center[0] + (x - center[0]) * factor, center[1] + (y - center[1]) * factor]

  // WHY the scene points (y from -200 to 60): Excalidraw centers the Board scene, so this band
  // lies between the toolbars and the two boxes, in view at 820 x 1180. A shape out of view
  // would show a cut live box (the live check of 11c catches that).
  // 11c. A box grows to 1.5 times around its center and stays in proportion.
  const boxCenter = [150, -130]
  const boxPath = dense([[70, -180], [230, -180], [230, -80], [70, -80], [70, -178]], 12)
  await oneShape(ctx, {
    label: "11c",
    type: "rectangle",
    path: boxPath,
    pointer: pen,
    next: toward(boxCenter, 1.5),
    steps: { shot: "05b-resize-box-live" },
    check: ({ item, live }) => {
      const ratio = item.width / item.height
      expect(near(item.width, 240, 14) && near(item.height, 150, 14) && near(ratio, 1.6, 0.06), `${name}: 11c a box grows 1.5 times and keeps its proportions`, `${Math.round(item.width)}x${Math.round(item.height)}, ratio ${ratio.toFixed(2)}`)
      expect(near(item.x + item.width / 2, boxCenter[0], 8) && near(item.y + item.height / 2, boxCenter[1], 8), `${name}: 11c the box grows around its center`, `center ${(item.x + item.width / 2).toFixed(1)}, ${(item.y + item.height / 2).toFixed(1)}`)
      // WHY the fixed 240 x 150: the live layer must show the grown box, not the box of the snap.
      expect(live && near(live.w, 240, 14) && near(live.h, 150, 14), `${name}: 11c the live layer shows the grown box before the lift`, live ? `${live.w.toFixed(0)}x${live.h.toFixed(0)}` : "no live shape")
    },
  })

  // 11d. A circle shrinks to 0.6 and stays a circle.
  const circleCenter = [520, -130]
  await oneShape(ctx, {
    label: "11d",
    type: "ellipse",
    path: circle(circleCenter[0], circleCenter[1], 60),
    pointer: pen,
    next: toward(circleCenter, 0.6),
    check: ({ item }) => {
      expect(near(item.width, 72, 10) && near(item.height, 72, 10), `${name}: 11d a circle shrinks to 0.6 and stays a circle`, `${Math.round(item.width)}x${Math.round(item.height)}`)
      expect(near(item.x + item.width / 2, circleCenter[0], 8) && near(item.y + item.height / 2, circleCenter[1], 8), `${name}: 11d the circle shrinks around its center`)
    },
  })

  // 11e. A line keeps its start. The end follows the pen. A small slope snaps to flat.
  await oneShape(ctx, {
    label: "11e",
    type: "line",
    path: line(100, -20, 360, -20),
    pointer: pen,
    next: ([x, y]) => [x + 120, y - 6],
    steps: { shot: "05c-resize-line-live" },
    check: ({ item }) => {
      const [dx, dy] = item.points[item.points.length - 1]
      expect(item.points.length === 2 && near(item.x, 100, 4) && near(item.y, -20, 4), `${name}: 11e the start of a line stays where it was`, `start ${item.x.toFixed(1)}, ${item.y.toFixed(1)}`)
      expect(near(dx, 380, 12) && Math.abs(dy) < 0.5, `${name}: 11e the end follows the pen and a slope under 3 degrees snaps to flat`, `end ${dx.toFixed(1)}, ${dy.toFixed(1)}`)
    },
  })

  // 11f. A line turns when the pen goes far off the line.
  await oneShape(ctx, {
    label: "11f",
    type: "line",
    path: line(100, 50, 360, 50),
    pointer: pen,
    next: ([x, y]) => [x + 60, y - 140],
    check: ({ item }) => {
      const [dx, dy] = item.points[item.points.length - 1]
      expect(near(item.x, 100, 4) && near(item.y, 50, 4) && near(dx, 320, 12) && near(dy, -140, 12), `${name}: 11f the end of a line follows a pen that moves up`, `end ${dx.toFixed(1)}, ${dy.toFixed(1)}`)
    },
  })

  // 11g. The mouse works the same way.
  const mouseCenter = [560, -10]
  await oneShape(ctx, {
    label: "11g",
    type: "rectangle",
    path: dense([[500, -40], [620, -40], [620, 20], [500, 20], [500, -38]], 12),
    pointer: mouse,
    next: toward(mouseCenter, 1.5),
    check: ({ item }) => {
      expect(near(item.width, 180, 14) && near(item.height, 90, 14) && near(item.width / item.height, 2, 0.08), `${name}: 11g the mouse resizes a box with the button held`, `${Math.round(item.width)}x${Math.round(item.height)}`)
    },
  })

  // 11h. A shake under 4 px changes nothing.
  const known = new Set((await alive(a)).map((e) => e.id))
  const v = await view(a)
  const smallPath = dense([[300, -100], [380, -100], [380, -50], [300, -50], [300, -98]], 10)
  await down(a, clientPath(v, smallPath), pen)
  await sleep(900)
  const [px, py] = client(v, 300, -98)
  await moveOn(a, [[px + 2, py + 1], [px - 1, py + 3], [px + 1, py - 2]], pen)
  await release(a)
  await settle(a, 300)
  const made = await fresh(a, known, "rectangle")
  expect(made.length === 1 && near(made[0].width, 80, 8) && near(made[0].height, 50, 8), `${name}: 11h a hand shake under 4 px leaves the snapped box as it was`, made[0] ? `${Math.round(made[0].width)}x${Math.round(made[0].height)}` : "none")
  await shot(a, "05d-resize-after-shake")
  await probe(a, "d.undo()")
  await settle(a, 300)
}

// Steps DM-1 to DM-5 of unit 4.12 part C (Q-A 2:14.4): a hold that does not snap writes one
// "shape-miss" line in a diagram too, with the same rules as on a PDF. The strokes are in scene
// units. The size in the line is in screen px, so it is the scene size times the zoom.
export async function checkShapeMissDiagram(ctx) {
  const { a, name, expect, shot } = ctx
  const pen = { pointerType: "pen", pointerId: 7 }
  const S = 110
  await installMissCatcher(a)
  const known = new Set((await alive(a)).map((e) => e.id))
  const v = await view(a)
  const clientOf = (points) => clientPath(v, points)
  const toScreen = (n) => n * v.zoom

  // DM-1 A box with sides that bow out by 19 percent: refused by the box rule.
  await pickTool(a, "pen")
  await down(a, clientOf(bentSquare(60, -200, S, 0.19 * S, 6)), pen)
  await sleep(900)
  await release(a)
  await settle(a, 200)

  // DM-2 Three quarters of a circle: refused by the gap rule.
  await down(a, clientOf(openArc(420, -145, S / 2, 0.75)), pen)
  await sleep(900)
  await release(a)
  await settle(a, 200)

  // DM-3 A good square, a pause of 380 ms (less than the hold of 500 ms), then a move of 14 px.
  await down(a, clientOf(goodSquare(60, -40, S, 6)), pen)
  await sleep(380)
  const [px, py] = clientOf([goodSquare(60, -40, S, 6).at(-1)])[0]
  await moveOn(a, [[px + 5, py], [px + 10, py], [px + 14, py]], pen)
  await release(a)
  await settle(a, 200)

  // DM-4 The same square with a hold of 900 ms snaps and writes no line.
  await down(a, clientOf(goodSquare(250, -40, S, 6)), pen)
  await sleep(900)
  await release(a)
  await settle(a, 300)
  const rectangles = (await fresh(a, known, "rectangle")).length

  // DM-5 A highlighter loop: only a line is a shape for the highlighter.
  await pickTool(a, "highlighter")
  await down(a, clientOf(openArc(480, -40 + S / 2, S / 2, 1.04)), pen)
  await sleep(900)
  await release(a)
  await settle(a, 200)
  await shot(a, "05e-miss-strokes")

  const texts = await waitMiss(a, 4, { extra: 6_500 })
  const lines = texts.map(parseMiss)
  const detail = texts.map((text) => text.split(" | ")[0]).join(" || ") || "no line"
  const rules = lines.map((line) => line.rule)

  const one = lines.find((line) => line.rule === "box-error")
  expect(one && one.tool === "pen" && near(one.w, toScreen(S), 4) && near(one.h, toScreen(S), 4) && near(one.limit, 6.5, 0.01) && one.value > one.limit, `${name}: DM-1 a box with bent sides in a diagram writes a line with the box rule, the value over its limit of 6.5 and the size in screen px`, detail)
  const two = lines.find((line) => line.rule === "close-gap")
  expect(two && two.tool === "pen" && near(two.limit, 20, 0.01) && two.value > 20, `${name}: DM-2 an open loop in a diagram writes a line with the close-gap rule`, detail)
  const three = lines.find((line) => line.rule === "hold-moved")
  expect(three && three.limit === 4 && three.value > 4 && three.value < 20 && three.paused >= 300 && three.paused < 900 && three.shape === "box", `${name}: DM-3 a pen that moves after a pause in a diagram writes a hold-moved line with the move, the pause and the shape that it broke`, detail)
  expect(rectangles === 1, `${name}: DM-4 a good square with a hold of 900 ms still snaps to one rectangle in a diagram`, `${rectangles} rectangles`)
  const five = lines.find((line) => line.tool === "highlighter")
  expect(five && /^line-/.test(five.rule), `${name}: DM-5 a highlighter loop in a diagram writes a line with the tool "highlighter" and a line rule`, detail)
  expect(lines.length === 4 && [...rules].sort().join(",") === ["box-error", "close-gap", "hold-moved", five?.rule].sort().join(","), `${name}: DM-4 exactly 4 lines for the 5 strokes: the good square wrote none`, `${lines.length} lines: ${rules.join(", ")}`)

  // Leave the diagram as it was.
  await pickTool(a, "pen")
  for (let i = 0; i < 6 && (await alive(a)).some((e) => !known.has(e.id)); i++) {
    await probe(a, "d.undo()")
    await settle(a, 300)
  }
}
