// The browser steps of unit 4.12 part B: the build commit on the top bar (Q-A 2:12.1, Q-A 2:14.3).
// `X_PDF_CHECK_ONLY=build-badge pnpm check:editor` runs them alone. check-editor.mjs runs the PDF
// and list steps in the full check too. The diagram steps make their own contexts, a fake Mac and a
// bridge, like the other diagram steps. They run only with `X_PDF_CHECK_ONLY=build-badge`.
//
// Line 1: the commit shows at the right end of the bar, small and gray, on the list, in a PDF and in a
// diagram, at the sizes of both iPads. No button of the bar moves, is cut or leaves the window.
// Line 2: when a newer build waits, the text is orange and reads "<commit>, update ready".
//
// The orange state runs in two ways.
// - A real service worker (Chromium, and WebKit when the worker takes control of the page): the
//   step changes the bytes of dist/service-worker.js, so the browser finds a new worker, and then
//   restores the file. The new worker waits, because no skipWaiting runs.
// - A fake registration, in every browser: an init script gives navigator.serviceWorker a fake
//   registration. The page code of main.ts, watchUpdate and the badge run for real. Only the worker
//   is fake. WHY: Playwright WebKit may not give a worker control of a page.

import { execFileSync } from "node:child_process"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { boardScene } from "./check-editor-diagram-tools.mjs"
import { fakeOpenChamber, makeMac, openApp, openDiagram, sleep, startBridge, writePorts } from "./check-editor-diagrams.mjs"
import { openToolPdf } from "./check-editor-textbox.mjs"

const SIZES = [
  { width: 1024, height: 736, label: "mini5-1024" },
  { width: 1590, height: 1160, label: "m1-1590" },
]
const COMMIT = /^[0-9a-f]{7,}( with changes)?$|^unknown$/
const BUTTONS = "button, [role='button'], label.bar-button"

// ---- Reading a bar ---------------------------------------------------------------------

// What the page shows in one bar: the badge, and the rect of every visible button.
const readBar = (page, selector) =>
  page.evaluate(
    ({ selector, buttons }) => {
      const bar = document.querySelector(selector)
      if (!bar) return null
      const badge = bar.querySelector(".build-badge")
      const rect = (el) => {
        const r = el.getBoundingClientRect()
        return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }
      }
      const shown = [...bar.querySelectorAll(buttons)].filter((el) => el.offsetParent !== null)
      const info = badge
        ? {
            text: badge.textContent,
            label: badge.getAttribute("aria-label"),
            title: badge.title,
            update: badge.dataset.update ?? null,
            hidden: badge.hidden,
            shown: badge.offsetParent !== null,
            tag: badge.tagName,
            role: badge.getAttribute("role"),
            tabindex: badge.getAttribute("tabindex"),
            action: badge.dataset.action ?? null,
            rect: rect(badge),
            color: getComputedStyle(badge).color,
            fontSize: parseFloat(getComputedStyle(badge).fontSize),
            isLast: badge.parentElement?.lastElementChild === badge,
            parent: badge.parentElement?.className ?? "",
          }
        : null
      return {
        bar: rect(bar),
        badge: info,
        buttons: shown.map((el, i) => ({ key: el.dataset.action ?? el.dataset.tool ?? el.className + i, ...rect(el) })),
        window: { width: innerWidth, height: innerHeight },
      }
    },
    { selector, buttons: BUTTONS },
  )

// The tops of the buttons with the badge hidden, then shown again. Same tops: the badge moved no button.
const topsWithout = (page, selector) =>
  page.evaluate(
    ({ selector, buttons }) => {
      const bar = document.querySelector(selector)
      const badge = bar.querySelector(".build-badge")
      const tops = () => [...bar.querySelectorAll(buttons)].filter((el) => el.offsetParent !== null).map((el) => Math.round(el.getBoundingClientRect().top))
      const was = badge.hidden
      badge.hidden = false
      const withBadge = tops()
      badge.hidden = true
      const without = tops()
      badge.hidden = was
      return { withBadge, without }
    },
    { selector, buttons: BUTTONS },
  )

const rgb = (text) => (/rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)/.exec(text) ?? []).slice(1, 4).map(Number)
const isGray = (text) => {
  const [r, g, b] = rgb(text)
  return r !== undefined && Math.abs(r - g) < 20 && Math.abs(g - b) < 20
}
const isOrange = (text) => {
  const [r, g, b] = rgb(text)
  return r !== undefined && r > g && g > b && r - b >= 80
}

async function waitFor(check, timeout = 8000) {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    if (await check()) return true
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  return false
}

// One bar at one size: the gray badge at the right end, and no button cut, moved or outside the window.
async function checkBarLine1({ name, expect, page, selector, what, size, head }) {
  const at = `${what}, ${size.width} x ${size.height}`
  const shown = await waitFor(async () => (await readBar(page, selector))?.badge?.shown === true)
  const state = await readBar(page, selector)
  const badge = state?.badge
  expect(
    shown && badge && COMMIT.test(badge.text) && badge.text.startsWith(head) && badge.label === `Build ${badge.text}` && badge.update === null,
    `${name}: B1 ${at}: the badge shows the commit and no update mark`,
    JSON.stringify({ text: badge?.text, label: badge?.label, update: badge?.update, head }),
  )
  if (!badge) return state
  expect(
    badge.tag === "SPAN" && badge.role === "note" && badge.tabindex === null && badge.action === null,
    `${name}: B1 ${at}: the badge is a span with no button, tab stop or action`,
    JSON.stringify({ tag: badge.tag, role: badge.role, tabindex: badge.tabindex, action: badge.action }),
  )
  expect(
    badge.fontSize <= 12 && isGray(badge.color),
    `${name}: B1 ${at}: the text is small and gray`,
    `font ${badge.fontSize}px, color ${badge.color}`,
  )
  const rightmost = Math.max(...state.buttons.map((button) => button.right))
  expect(
    badge.isLast && badge.rect.right >= rightmost - 0.5 && state.bar.right - badge.rect.right <= 40 && badge.rect.left >= state.bar.left,
    `${name}: B1 ${at}: the badge is at the right end of the bar, after the last button`,
    JSON.stringify({ badgeRight: badge.rect.right, buttonsRight: rightmost, barRight: state.bar.right, isLast: badge.isLast, parent: badge.parent }),
  )
  const outside = state.buttons.filter((button) => button.left < -0.5 || button.right > state.window.width + 0.5 || button.top < -0.5 || button.bottom > state.window.height + 0.5 || button.right > state.bar.right + 1 || button.left < state.bar.left - 1)
  expect(outside.length === 0, `${name}: B1 ${at}: no bar button is cut or outside the window`, outside.map((button) => `${button.key} ${Math.round(button.left)}-${Math.round(button.right)}`).join(", ") || `${state.buttons.length} buttons`)
  const tops = await topsWithout(page, selector)
  expect(
    tops.withBadge.length === tops.without.length && tops.withBadge.every((top, i) => top === tops.without[i]),
    `${name}: B1 ${at}: the badge moves no button to another row`,
    JSON.stringify({ withBadge: tops.withBadge.length, without: tops.without.length }),
  )
  return state
}

// The same short hash as the build constant. The build adds " with changes" for a dirty tree.
async function gitHead() {
  return execFileSync("git", ["rev-parse", "--short", "HEAD"], { encoding: "utf8" }).trim()
}

// ---- Line 2: the fake registration -------------------------------------------------------------

// An init script. It gives the page a fake service worker container and registration.
// `window.__fakeSw` lets a step start an update, like a new worker that installs and waits.
// With `waitingAtStart` the registration already has a waiting worker. With `controlled` false the
// page has no controller, like the first visit of an iPad.
const FAKE_SW = ({ waitingAtStart, controlled }) => {
  const listeners = {}
  const on = (type, fn) => ((listeners[type] ??= []).push(fn))
  const emit = (target, type) => (target[type] ?? []).forEach((fn) => fn())
  const registrationEvents = {}
  const workerEvents = {}
  const worker = { state: "installing", addEventListener: (type, fn) => ((workerEvents[type] ??= []).push(fn)) }
  const registration = {
    waiting: waitingAtStart ? { state: "installed" } : null,
    installing: null,
    active: { state: "activated" },
    addEventListener: (type, fn) => ((registrationEvents[type] ??= []).push(fn)),
    update: async () => {
      window.__fakeSw.updates += 1
    },
  }
  const container = {
    controller: controlled ? { state: "activated" } : null,
    register: async () => registration,
    addEventListener: on,
  }
  window.__fakeSw = {
    updates: 0,
    // A new worker is found. It installs, and it waits because the page has a controller.
    startUpdate() {
      registration.installing = worker
      emit(registrationEvents, "updatefound")
    },
    finishInstall() {
      worker.state = "installed"
      registration.waiting = controlled ? worker : null
      registration.installing = null
      emit(workerEvents, "statechange")
    },
    // The first worker of a first visit takes control of the page.
    claim() {
      container.controller = { state: "activated" }
      emit(listeners, "controllerchange")
    },
  }
  Object.defineProperty(navigator, "serviceWorker", { configurable: true, get: () => container })
}

async function fakeContext(browser, viewport, options) {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, hasTouch: true, serviceWorkers: "block", viewport })
  await context.addInitScript(FAKE_SW, options)
  return context
}

const badgeOf = async (page, selector) => (await readBar(page, selector))?.badge ?? null

// The orange state of one bar. `update` names the way that made it, for the messages.
async function expectOrange({ name, expect, page, selector, what, size, head, shot, shotLabel }) {
  const at = `${what}, ${size.width} x ${size.height}`
  const ready = await waitFor(async () => (await badgeOf(page, selector))?.update === "ready")
  const state = await readBar(page, selector)
  const badge = state?.badge
  expect(
    ready && badge?.shown && badge.text.startsWith(head) && /, update ready$/.test(badge.text),
    `${name}: B2 ${at}: the badge turns to "<commit>, update ready"`,
    JSON.stringify({ text: badge?.text, shown: badge?.shown, update: badge?.update }),
  )
  if (!badge) return
  const sentence = `Build ${badge.text}. Close x-pdf fully and open it again.`
  expect(
    badge.label === sentence && badge.title === sentence && isOrange(badge.color),
    `${name}: B2 ${at}: the text is orange and its label tells the user to close x-pdf fully and open it again`,
    JSON.stringify({ label: badge.label, color: badge.color }),
  )
  const outside = state.buttons.filter((button) => button.left < -0.5 || button.right > state.window.width + 0.5 || button.right > state.bar.right + 1 || button.left < state.bar.left - 1)
  const tops = await topsWithout(page, selector)
  expect(
    outside.length === 0 && tops.withBadge.length === tops.without.length && tops.withBadge.every((top, i) => top === tops.without[i]),
    `${name}: B2 ${at}: the longer text still moves or cuts no button`,
    outside.map((button) => button.key).join(", ") || `${state.buttons.length} buttons, badge ${badge.shown ? "shown" : "hidden"}`,
  )
  if (shot) await shot(page, shotLabel)
}

// ---- The page steps ---------------------------------------------------------------------------

export async function checkBuildBadge(name, page, shot, kit, options = {}) {
  const { expect } = kit
  const { distDir } = options
  const head = await gitHead()

  // B-1. The list bar at both sizes.
  // WHY the back tap: the full check runs this after the steps that leave a PDF open.
  if (!(await page.locator(".list-bar").first().isVisible())) await page.click('.view-bar [data-action="back"]')
  await page.waitForSelector(".list-bar", { state: "visible" })
  for (const size of SIZES) {
    await page.setViewportSize({ width: size.width, height: size.height })
    await page.waitForTimeout(300)
    await checkBarLine1({ name, expect, page, selector: ".list-bar", what: "list", size, head })
    await shot(page, `build-badge-01-list-${size.label}`)
  }

  // B-2. The top bar of a PDF at both sizes.
  await openToolPdf(name, page, kit, "build-badge-pdf", ["Build badge", "Some text on the page"], 2)
  for (const size of SIZES) {
    await page.setViewportSize({ width: size.width, height: size.height })
    await page.waitForTimeout(400)
    await checkBarLine1({ name, expect, page, selector: ".view-bar", what: "PDF", size, head })
    await shot(page, `build-badge-02-pdf-${size.label}`)
  }

  // B-3. A tap on the badge shows the sentence and does nothing else.
  await page.setViewportSize(SIZES[0])
  await page.waitForTimeout(300)
  const pageBefore = await page.evaluate(() => document.querySelector(".page")?.dataset.pageId ?? "")
  await page.click(".view-bar .build-badge")
  const toast = await waitFor(async () => (await page.evaluate(() => {
    const box = document.getElementById("message")
    return box && !box.hidden ? box.textContent : ""
  })).startsWith("Build "))
  expect(toast && (await page.locator(".view-bar").count()) === 1 && (await page.evaluate(() => document.querySelector(".page")?.dataset.pageId ?? "")) === pageBefore, `${name}: B3 a tap on the badge shows the build sentence and changes nothing else`, `toast ${toast}`)

  // B-4. The folded bar has no badge, and the unfolded bar has it again.
  await page.click('.view-bar [data-action="fold-toolbar"]')
  await page.waitForTimeout(400)
  const folded = await page.locator(".view-bar.folded .build-badge").count()
  await page.click('.view-bar [data-action="fold-toolbar"]')
  await page.waitForTimeout(500)
  const back = await waitFor(async () => (await badgeOf(page, ".view-bar"))?.shown === true)
  expect(folded === 0 && back, `${name}: B4 the folded bar shows no badge and the unfolded bar shows it again`, `badges in the folded bar ${folded}, shown again ${back}`)

  // B-5. Line 2 with a real service worker.
  await checkRealWorker({ name, expect, page, shot, distDir, head, kit })
}

// A changed dist/service-worker.js gives the browser a new worker. It waits, so the badge turns orange.
async function checkRealWorker({ name, expect, page, shot, distDir, head, kit }) {
  const controlled = await page
    .waitForFunction(() => navigator.serviceWorker?.controller != null, null, { timeout: 15_000 })
    .then(() => true)
    .catch(() => false)
  if (!controlled || !distDir) {
    // WHY a SKIP and not a FAIL: Playwright WebKit may not give a worker control of a page. The fake
    // registration steps below cover that case in every browser.
    kit.skip?.(`${name}: B5 real worker`, controlled ? "no dist folder given" : "the service worker did not take control of the page")
    return
  }
  const file = path.join(distDir, "service-worker.js")
  const original = readFileSync(file, "utf8")
  try {
    await page.setViewportSize(SIZES[0])
    // A marker that a reload of the page would remove.
    await page.evaluate(() => (window.__badgeMarker = "same page"))
    writeFileSync(file, `${original}\n// check build-badge ${Date.now()}\n`)
    // WHY an event: the page asks the browser for a new worker when it comes back to the front.
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")))
    await expectOrange({ name, expect, page, selector: ".view-bar", what: "PDF with a real waiting worker", size: SIZES[0], head, shot, shotLabel: "build-badge-03-pdf-orange-real-mini5-1024" })
    const marker = await page.evaluate(() => window.__badgeMarker ?? "")
    const waiting = await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.getRegistration()
      return { waiting: registration?.waiting != null, active: registration?.active != null }
    })
    expect(marker === "same page" && waiting.waiting && waiting.active, `${name}: B5 the new worker waits and the page does not reload`, JSON.stringify({ marker, ...waiting }))
    // The orange text is on the list too, after a way back to it.
    await page.click('.view-bar [data-action="back"]')
    await page.waitForSelector(".list-bar", { state: "visible" })
    await expectOrange({ name, expect, page, selector: ".list-bar", what: "list with a real waiting worker", size: SIZES[0], head, shot, shotLabel: "build-badge-04-list-orange-real-mini5-1024" })
  } finally {
    writeFileSync(file, original)
  }
}

// ---- Line 2 with a fake registration (every browser) ------------------------------------------

export async function checkBuildBadgeFake(name, browser, ctx) {
  const { expect, base, shotFile } = ctx
  const head = await gitHead()
  const shot = async (page, label) => {
    const file = shotFile(label)
    await page.screenshot({ path: file })
    console.log(`      screenshot ${file}`)
  }
  const problems = []
  // F-1. No update at start: gray. Then a new worker installs: orange, and the page stays the same.
  let context = await fakeContext(browser, SIZES[0], { waitingAtStart: false, controlled: true })
  try {
    const page = await openApp(context, base, "F1", problems)
    await page.waitForSelector(".list-bar .build-badge", { state: "visible" })
    const first = await badgeOf(page, ".list-bar")
    expect(first?.update === null && first.text.startsWith(head) && !/update ready/.test(first.text), `${name}: B2 fake worker: no update mark while no build waits`, JSON.stringify(first && { text: first.text, update: first.update }))
    await page.evaluate(() => (window.__badgeMarker = "same page"))
    const before = await page.evaluate(() => window.__fakeSw.updates)
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")))
    const after = await page.evaluate(() => window.__fakeSw.updates)
    expect(after > before, `${name}: B2 fake worker: the page looks for a new build when it comes back to the front`, `update() calls ${before} then ${after}`)
    await page.evaluate(() => window.__fakeSw.startUpdate())
    await page.evaluate(() => window.__fakeSw.finishInstall())
    await expectOrange({ name, expect, page, selector: ".list-bar", what: "list with a fake waiting worker", size: SIZES[0], head, shot, shotLabel: "build-badge-05-list-orange-mini5-1024" })
    expect((await page.evaluate(() => window.__badgeMarker)) === "same page", `${name}: B2 fake worker: the page does not reload when a build waits`)
    // The text is the same after a way into a PDF, and the bar of the PDF has it too.
    await openToolPdf(name, page, ctx.kit, "build-badge-fake", ["Build badge fake"], 1)
    await page.setViewportSize(SIZES[0])
    await expectOrange({ name, expect, page, selector: ".view-bar", what: "PDF with a fake waiting worker", size: SIZES[0], head, shot, shotLabel: "build-badge-06-pdf-orange-mini5-1024" })
    await page.setViewportSize(SIZES[1])
    await expectOrange({ name, expect, page, selector: ".view-bar", what: "PDF with a fake waiting worker", size: SIZES[1], head, shot, shotLabel: "build-badge-07-pdf-orange-m1-1590" })
  } finally {
    await context.close()
  }

  // F-2. A build that waits when the page opens shows at once.
  context = await fakeContext(browser, SIZES[0], { waitingAtStart: true, controlled: true })
  try {
    const page = await openApp(context, base, "F2", problems)
    await page.waitForSelector(".list-bar .build-badge", { state: "visible" })
    await expectOrange({ name, expect, page, selector: ".list-bar", what: "list, build waits at start", size: SIZES[0], head })
  } finally {
    await context.close()
  }

  // F-3. The first visit: no controller. The first worker is no update.
  context = await fakeContext(browser, SIZES[0], { waitingAtStart: false, controlled: false })
  try {
    const page = await openApp(context, base, "F3", problems)
    await page.waitForSelector(".list-bar .build-badge", { state: "visible" })
    await page.evaluate(() => window.__fakeSw.startUpdate())
    await page.evaluate(() => window.__fakeSw.finishInstall())
    await page.evaluate(() => window.__fakeSw.claim())
    await page.waitForTimeout(500)
    const badge = await badgeOf(page, ".list-bar")
    expect(badge?.update === null && !/update ready/.test(badge.text), `${name}: B2 fake worker: the first worker of a first visit shows no update mark`, JSON.stringify(badge && { text: badge.text, update: badge.update }))
  } finally {
    await context.close()
  }
  expect(problems.length === 0, `${name}: B-fake no page errors or console errors`, problems.slice(0, 3).join(" | "))
}

// ---- The diagram steps (own contexts, a fake Mac, a bridge) ------------------------------------

export async function checkBuildBadgeDiagram(name, browser, ctx) {
  const { expect, base, hubHttp, hubWs, shotFile } = ctx
  const head = await gitHead()
  const problems = []
  const home = mkdtempSync(path.join(os.tmpdir(), "x-pdf-check-build-badge-"))
  const bridges = []
  const fakes = []
  const contexts = []
  const shot = async (page, label) => {
    const file = shotFile(label)
    await page.screenshot({ path: file })
    console.log(`      screenshot ${file}`)
  }
  try {
    const mac = makeMac("MacBadge", home, { tools: { board: { title: "Board", version: 3, scene: boardScene() } } })
    const fake = fakeOpenChamber("MacBadge", [mac.folders.tools])
    await fake.start()
    fakes.push(fake)
    writePorts(mac.folders.tools, fake.port)
    bridges.push(await startBridge("MacBadge", mac.root, hubHttp, hubWs))
    for (const size of SIZES) {
      const context = await browser.newContext({ ignoreHTTPSErrors: true, hasTouch: true, serviceWorkers: "block", viewport: { width: size.width, height: size.height } })
      await context.addInitScript(FAKE_SW, { waitingAtStart: false, controlled: true })
      contexts.push(context)
      const page = await openApp(context, base, `D-${size.label}`, problems)
      await openDiagram(page, "MacBadge", "tools", "Board")
      await sleep(800)
      await checkBarLine1({ name, expect, page, selector: ".diagram-bar", what: "diagram", size, head })
      const inner = await page.locator(".diagram-view .view-bar .build-badge").count()
      expect(inner === 0, `${name}: B1 diagram, ${size.width} x ${size.height}: the x-pdf bar under the diagram bar has no second badge`, `badges ${inner}`)
      // The x-pdf bar and the Excalidraw bar keep their buttons inside the window.
      const cut = await page.evaluate(() => [...document.querySelectorAll(".diagram-view .view-bar button, .diagram-bar button")].filter((el) => el.offsetParent !== null).filter((el) => {
        const r = el.getBoundingClientRect()
        return r.left < -0.5 || r.right > innerWidth + 0.5
      }).length)
      expect(cut === 0, `${name}: B1 diagram, ${size.width} x ${size.height}: no diagram bar button is outside the window`, `${cut} outside`)
      await shot(page, `build-badge-08-diagram-${size.label}`)
      await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")))
      await page.evaluate(() => window.__fakeSw.startUpdate())
      await page.evaluate(() => window.__fakeSw.finishInstall())
      await expectOrange({ name, expect, page, selector: ".diagram-bar", what: "diagram with a fake waiting worker", size, head, shot, shotLabel: `build-badge-09-diagram-orange-${size.label}` })
    }
  } finally {
    for (const context of contexts) await context.close().catch(() => undefined)
    for (const bridge of bridges) await bridge.stop().catch(() => undefined)
    for (const fake of fakes) await fake.stop().catch(() => undefined)
  }
  expect(problems.length === 0, `${name}: B-diagram no page errors or console errors`, problems.slice(0, 3).join(" | "))
}
