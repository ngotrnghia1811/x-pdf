// Helpers for the steps of unit 4.12 part C: one "shape-miss" line in the hub log for each
// hold that does not snap (Q-A 2:12.4, Q-A 2:14.4). The PDF steps (check-editor-shape-resize.mjs)
// and the diagram steps (check-editor-shape-resize-diagram.mjs) share them.
//
// WHY a patch of fetch: the client log sends its lines to the hub every 5 s. The patch keeps a
// copy in the page, so a step reads the exact lines of its own strokes.

// The patch runs in the page after it loaded, so it works for a check that has a page already.
export const installMissCatcher = (page) =>
  page.evaluate(() => {
    window.__missLines = []
    if (window.__missPatched) return
    window.__missPatched = true
    const original = window.fetch
    window.fetch = function (input, init) {
      try {
        const url = typeof input === "string" ? input : input.url
        if (/\/log$/.test(url) && init && typeof init.body === "string") window.__missLines.push(...(JSON.parse(init.body).lines ?? []))
      } catch {}
      return original.apply(this, arguments)
    }
  })

// The texts of the "shape-miss" lines that the page sent since the last `installMissCatcher`.
export const missTexts = (page) => page.evaluate(() => (window.__missLines ?? []).filter((line) => line.kind === "shape-miss").map((line) => line.text))

// Waits until the page has sent `count` lines (the log sends every 5 s), then waits a little more
// so that a line that must NOT come has time to come. Returns the texts.
export async function waitMiss(page, count, { timeout = 16_000, extra = 1_500 } = {}) {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    if ((await missTexts(page)).length >= count) break
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  await new Promise((resolve) => setTimeout(resolve, extra))
  return missTexts(page)
}

// "pen size=160x160 rule=box-error value=11.9% limit=6.5% also=oval-error:14%/6% | canvas=..." as fields.
export function parseMiss(text) {
  const head = text.split(" | ")[0]
  const [tool, ...rest] = head.split(" ")
  const fields = Object.fromEntries(
    rest.map((token) => {
      const at = token.indexOf("=")
      return [token.slice(0, at), token.slice(at + 1)]
    }),
  )
  const [w, h] = (fields.size ?? "0x0").split("x").map(Number)
  return { tool, w, h, rule: fields.rule, value: parseFloat(fields.value), limit: parseFloat(fields.limit), paused: parseFloat(fields.paused), shape: fields.shape, also: fields.also, head }
}

// A square whose four sides bow out by `bend` px: a hand that cannot draw a straight side.
// The points are `spacing` px apart. The corner of the end is the corner of the start.
export function bentSquare(left, top, size, bend, spacing = 4) {
  const corners = [[left, top], [left + size, top], [left + size, top + size], [left, top + size], [left, top]]
  const out = []
  for (let i = 1; i < corners.length; i++) {
    const [x0, y0] = corners[i - 1]
    const [x1, y1] = corners[i]
    const length = Math.hypot(x1 - x0, y1 - y0)
    const steps = Math.max(1, Math.round(length / spacing))
    const nx = -(y1 - y0) / length
    const ny = (x1 - x0) / length
    for (let j = i === 1 ? 0 : 1; j <= steps; j++) {
      const t = j / steps
      const d = bend * Math.sin(Math.PI * t)
      out.push([x0 + (x1 - x0) * t + nx * d, y0 + (y1 - y0) * t + ny * d])
    }
  }
  return out
}

// A circle that stops after `turns` turns: an open loop.
export function openArc(cx, cy, radius, turns = 0.75, count = 48) {
  return Array.from({ length: count + 1 }, (_, i) => {
    const angle = (i / count) * Math.PI * 2 * turns - Math.PI / 2
    return [cx + radius * Math.cos(angle), cy + radius * Math.sin(angle)]
  })
}

// A square with a good shape: four straight sides, the end on the start.
export function goodSquare(left, top, size, spacing = 4) {
  return bentSquare(left, top, size, 0, spacing)
}
