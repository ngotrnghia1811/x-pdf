import path from "node:path"
import { openToolPdf } from "./check-editor-textbox.mjs"

// The steps of unit 4.10 (polish 6). X_PDF_CHECK_ONLY=polish6 runs them alone.
// - P6-1 to P6-5: line 0, a refused IndexedDB write loses no stroke (Q-A 2:8.2).

// WHY this script: it makes the page refuse writes of y-indexeddb on demand, like
// WebKit on the iPad mini 5 while the page hides. It also lets a step set
// document.visibilityState, because a headless page never hides.
// The refusal aborts the transaction after the add. The library then gets a
// rejected promise that nobody handles, as on the iPad.
const REFUSE_SCRIPT = () => {
  window.__x = { fail: false, vis: "visible" }
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => window.__x.vis })
  const add = IDBObjectStore.prototype.add
  IDBObjectStore.prototype.add = function (...args) {
    const request = add.apply(this, args)
    if (window.__x.fail && this.name === "updates") this.transaction.abort()
    return request
  }
}

const strokes = (page, n = 1) => page.evaluate((n) => Number(document.querySelector(`.page[data-page="${n}"]`)?.dataset.strokes ?? -1), n)

async function waitFor(check, timeout = 12_000) {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    if (await check()) return true
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  return false
}

// A context with no hub. Its sockets close at once, like a Wi-Fi that is gone, so the
// hub never gets a stroke and only IndexedDB can keep it.
async function offlineContext(parent, viewport) {
  const context = await parent.context().browser().newContext({ ignoreHTTPSErrors: true, hasTouch: true, serviceWorkers: "block", viewport })
  const logs = []
  await context.route("**/log", async (route) => {
    logs.push(...(route.request().postDataJSON()?.lines ?? []))
    await route.fulfill({ status: 204, body: "" })
  })
  await context.routeWebSocket(/\/sync\//, (socket) => socket.close())
  await context.addInitScript(REFUSE_SCRIPT)
  return { context, logs }
}

// ---- Line 0 ------------------------------------------------------------------------------

export async function checkWriteRetry(name, parent, kit) {
  const { context, logs } = await offlineContext(parent, { width: 820, height: 1180 })
  const page = await context.newPage()
  const rejections = []
  page.on("pageerror", (error) => rejections.push(error.message))
  try {
    await page.goto(parent.url().split("#")[0])
    await page.waitForSelector("body[data-ready='1']")
    await page.waitForSelector(".list-bar", { state: "visible" })
    await openToolPdf(name, page, kit, `polish6-write-${name}`, ["Write retry", "Second line"], 1)
    await kit.drag(page, { pointerType: "pen", pointerId: 11, from: [0.2, 0.3], to: [0.8, 0.3] })
    kit.expect(await waitFor(async () => (await strokes(page)) === 1, 3000), `${name}: P6-1 a stroke with a working store is written`, `strokes ${await strokes(page)}`)
    await page.waitForTimeout(500)
    const quiet = logs.filter((line) => line.kind === "store").length === 0
    // The page hides and the browser refuses every write.
    await page.evaluate(() => {
      window.__x.vis = "hidden"
      window.__x.fail = true
      document.dispatchEvent(new Event("visibilitychange"))
    })
    await kit.drag(page, { pointerType: "pen", pointerId: 12, from: [0.2, 0.4], to: [0.8, 0.4] })
    await page.waitForTimeout(300)
    const memory = await strokes(page)
    const sawFailure = await waitFor(() => logs.some((line) => line.kind === "store" && /^x-pdf-ink-\w+ write failed: \w+/.test(line.text)))
    const failed = logs.filter((line) => line.kind === "store")
    kit.expect(quiet && memory === 2 && sawFailure, `${name}: P6-2 a refused write logs one "write failed" line and the stroke stays in memory`, JSON.stringify({ quiet, memory, failed: failed.map((line) => line.text.split(" | ")[0]) }))
    const sawRetry = await waitFor(() => logs.some((line) => line.kind === "store" && / retry failed: \w+/.test(line.text)))
    kit.expect(sawRetry && !logs.some((line) => line.kind === "store" && / retry ok/.test(line.text)), `${name}: P6-3 while the page stays hidden and the browser refuses, a retry fails and logs "retry failed"`, JSON.stringify(logs.filter((line) => line.kind === "store").map((line) => line.text.split(" | ")[0])))
    // The page shows again and the browser accepts writes.
    await page.evaluate(() => {
      window.__x.fail = false
      window.__x.vis = "visible"
      document.dispatchEvent(new Event("visibilitychange"))
    })
    const sawOk = await waitFor(() => logs.some((line) => line.kind === "store" && /^x-pdf-ink-\w+ retry ok after \d+ failed write/.test(line.text)))
    kit.expect(sawOk, `${name}: P6-4 when the page shows again, a retry writes the state and logs "retry ok"`, JSON.stringify(logs.filter((line) => line.kind === "store").map((line) => line.text.split(" | ")[0])))
    const noContent = logs.filter((line) => line.kind === "store").every((line) => /^x-pdf-(ink-\w+|library) (write failed|retry failed|retry ok)/.test(line.text) && !/Write retry|Second line/.test(line.text))
    kit.expect(noContent, `${name}: P6-5 the log lines name the database and the result, and hold no page content`)
    // The hub has nothing. A reload shows what IndexedDB holds.
    await page.reload()
    await page.waitForSelector("body[data-ready='1']")
    // The address names the PDF, so the reload opens it again.
    await page.waitForSelector('.page[data-page="1"][data-rendered="1"]', { timeout: 20_000 })
    const after = await waitFor(async () => (await strokes(page)) === 2, 5000)
    kit.expect(after, `${name}: P6-6 after a reload with no hub, both strokes are still there`, `strokes ${await strokes(page)}`)
    const odd = rejections.filter((text) => !/abort/i.test(text))
    kit.expect(odd.length === 0, `${name}: P6-7 the only page errors are the refused writes of the library`, `${rejections.length} errors, others: ${odd.join(" | ")}`)
  } finally {
    await context.close()
  }
}

export async function checkPolish6(name, parent, shot, kit) {
  await checkWriteRetry(name, parent, kit)
}
