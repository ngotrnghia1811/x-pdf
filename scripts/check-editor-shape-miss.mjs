// The browser steps of unit 4.12 part C on a PDF: one "shape-miss" line in the hub log for each
// hold that does not snap (Q-A 2:12.4 "also sometime the snapping does not work?", Q-A 2:14.4).
// `X_PDF_CHECK_ONLY=shape-resize pnpm check:editor` runs them at the end of the shape resize steps.
// The steps in a diagram are in check-editor-shape-resize-diagram.mjs.
//
// What this does, at 1024 x 736 (the iPad mini 5):
// - SM-1 a box with bent sides is refused. The line names box-error with the value and the limit.
// - SM-2 an open loop is refused. The line names close-gap.
// - SM-3 a pen that moves after a pause of 400 ms writes a hold-moved line.
// - SM-4 a good square snaps and writes NO line.
// - SM-5 a highlighter loop writes a line for the highlighter.
// - SM-6 the lines are in the hub log file, and no stroke changed what it snaps.
//
// All input is synthetic Pointer Events of type "pen". The helpers of the steps come from
// check-editor-shape-resize.mjs (the pen), so the two files never import each other.

import { existsSync, readFileSync, statSync } from "node:fs"
import path from "node:path"
import { roughEllipse } from "./check-editor-lasso.mjs"
import { bentSquare, goodSquare, installMissCatcher, openArc, parseMiss, waitMiss } from "./check-editor-shape-miss-kit.mjs"

const near = (a, b, tolerance) => Math.abs(a - b) <= tolerance

export async function checkShapeMiss(name, page, shot, kit, h) {
  const { expect, strokesOf } = kit
  const { penDown, penMove, penUp, run, onPage, open, tool, waitStrokes, shapesOf, pageId } = h
  const logFile = path.join(kit.hubDataDir(), "logs", "client.log")
  const logBytes = existsSync(logFile) ? statSync(logFile).size : 0

  await tool("pen")
  const r = await open(pageId, 1)
  const W = r.width
  const size = 0.16 * W
  await installMissCatcher(page)
  const base = await strokesOf(page, pageId)

  // SM-1 A box whose sides bow out by 19 percent of the side: the box rule refuses it.
  await penDown(page, onPage(r, bentSquare(0.08 * W, 0.08 * W, size, 0.19 * size)), { pointerId: 91 })
  await penUp(page)
  await waitStrokes(pageId, base + 1)

  // SM-2 Three quarters of a circle: the end is far from the start.
  await penDown(page, onPage(r, openArc(0.6 * W, 0.18 * W, size / 2, 0.75)), { pointerId: 92 })
  await penUp(page)
  await waitStrokes(pageId, base + 2)

  // SM-3 A good square, then a pause of 400 ms (less than the hold of 500 ms), then a move of 14 px.
  const squareAt = onPage(r, goodSquare(0.08 * W, 0.38 * W, size))
  await penDown(page, squareAt, { pointerId: 93, holdMs: 400 })
  const last = await page.evaluate(() => window.__sr.last)
  await penMove(page, run(last, [last[0] + 14, last[1]], 3))
  await penUp(page)
  await waitStrokes(pageId, base + 3)
  const shapesAfter3 = await shapesOf(pageId)

  // SM-4 The same square with a hold of 650 ms snaps. It must write no line.
  await penDown(page, onPage(r, goodSquare(0.42 * W, 0.38 * W, size)), { pointerId: 94 })
  await penUp(page)
  await waitStrokes(pageId, base + 4)
  const shapesAfter4 = await shapesOf(pageId)

  // SM-5 A highlighter loop: the highlighter makes only a line, so a loop is refused with a line rule.
  await tool("highlighter")
  await penDown(page, onPage(r, roughEllipse(15, 0.6 * W, 0.62 * W, size / 2, size / 2)), { pointerId: 95 })
  await penUp(page)
  await waitStrokes(pageId, base + 5)
  await tool("pen")
  await shot(page, "shape-miss-01-pdf-strokes")

  // The log sends its lines every 5 s. The wait is long enough for a line that must not come.
  const texts = await waitMiss(page, 4, { extra: 6_500 })
  const lines = texts.map(parseMiss)
  const rules = lines.map((line) => line.rule).join(", ")
  // WHY the heads: the client log adds the facts of the device after " | ", which is noise here.
  const detail = texts.map((text) => text.split(" | ")[0]).join(" || ") || "no line"

  const one = lines.find((line) => line.rule === "box-error")
  expect(
    one && one.tool === "pen" && near(one.w, size, 4) && near(one.h, size, 4) && near(one.limit, 6.5, 0.01) && one.value > one.limit && /^oval-error:/.test(one.also ?? ""),
    `${name}: SM-1 a box with bent sides writes a line with the tool, the size, the box rule, the value over its limit of 6.5 and the oval rule`,
    detail,
  )
  const two = lines.find((line) => line.rule === "close-gap")
  expect(two && two.tool === "pen" && near(two.limit, 20, 0.01) && two.value > 20 && near(two.w, size, 6), `${name}: SM-2 an open loop writes a line with the close-gap rule, the gap over its limit of 20 percent`, detail)
  const three = lines.find((line) => line.rule === "hold-moved")
  expect(
    three && three.tool === "pen" && three.limit === 4 && three.value > 4 && three.value < 20 && three.paused >= 300 && three.paused < 900 && three.shape === "box" && near(three.w, size, 4),
    `${name}: SM-3 a pen that moves after a pause of 400 ms writes a hold-moved line with the move, the limit of 4 px, the pause and the shape that it broke`,
    detail,
  )
  expect(shapesAfter3.split(",").pop() !== "box", `${name}: SM-3 the stroke that the pen moved on stays a plain stroke`, `shapes "${shapesAfter3}"`)
  expect(shapesAfter4.split(",").pop() === "box", `${name}: SM-4 a good square with a hold of 650 ms still snaps to a box`, `shapes "${shapesAfter4}"`)
  const five = lines.find((line) => line.tool === "highlighter")
  expect(five && /^line-/.test(five.rule) && near(five.w, size, 8), `${name}: SM-5 a highlighter loop writes a line with the tool "highlighter" and a line rule`, detail)
  expect(lines.length === 4 && rules.split(", ").sort().join(",") === ["box-error", "close-gap", "hold-moved", five?.rule].sort().join(","), `${name}: SM-4 exactly 4 lines for the 5 strokes: the good square wrote none`, `${lines.length} lines: ${rules}`)

  // SM-6 The lines reach the hub log file. The file adds the kind "shape-miss" after the device name.
  const file = existsSync(logFile) ? readFileSync(logFile).subarray(logBytes).toString() : ""
  const inFile = texts.map((text) => file.includes(`shape-miss ${text.split(" | ")[0]}`))
  expect(inFile.length === 4 && inFile.every(Boolean), `${name}: SM-6 the 4 lines are in the hub log file client.log`, `${inFile.join(", ")} of ${texts.length}`)

  // Leave the page as it was.
  for (let i = 0; i < 8 && (await strokesOf(page, pageId)) > base; i++) {
    await page.click('[data-action="undo"]')
    await page.waitForTimeout(250)
  }
}
