import { testHooks } from "../app/test-hooks"
import { MAX_RESTARTS, REAL_TIMERS, RENDER_TIMEOUT_MS, RESTART_WINDOW_MS, RenderTimeout, RestartLimit, guardRender, isWorkerFailure, type Timers } from "./render-guard"
import type { OpenPdf } from "./pdf-document"

// An OpenPdf that repairs itself. A render that hangs, or a worker that fails,
// destroys the pdf.js document and opens it again from the stored bytes with a
// new worker. The caller keeps the same object.
//
// WHY a wrapper: main.ts, the PdfPool, the page column, the pictures and the
// search all hold the OpenPdf of the own PDF. One object that swaps its inside
// keeps them all consistent with no change in their code.

export interface ResilientOptions {
  // Opens the document again from the bytes that this device keeps.
  reopen(): Promise<OpenPdf>
  // Writes a line of the client log.
  log(kind: string, text: string): void
  // The time limit of one render. A function so that a test can change it.
  timeoutMs?: () => number
  timers?: Timers
  now?: () => number
}

export function makeResilientPdf(first: OpenPdf, options: ResilientOptions): OpenPdf {
  const timers = options.timers ?? REAL_TIMERS
  const limit = new RestartLimit(MAX_RESTARTS, RESTART_WINDOW_MS, options.now ?? (() => Date.now()))
  const listeners = new Set<() => void>()
  let current = first
  let restarting: Promise<void> | null = null
  let dead = false

  function restart(reason: string): Promise<void> {
    if (restarting || dead) return restarting ?? Promise.resolve()
    if (!limit.allow()) {
      options.log("restart-refused", `${reason}: 3 restarts in the last minute`)
      return Promise.resolve()
    }
    options.log("restart", reason)
    const old = current
    // WHY no wait: destroy() of a stuck worker can hang too.
    void old.destroy().catch(() => undefined)
    restarting = options
      .reopen()
      .then(
        (next) => {
          if (dead) return void next.destroy().catch(() => undefined)
          current = next
          options.log("restart-done", "the worker is new")
          for (const listener of listeners) listener()
        },
        (error: unknown) => options.log("restart-failed", error instanceof Error ? error.message : String(error)),
      )
      .finally(() => {
        restarting = null
      })
    return restarting
  }

  return {
    get pageCount() {
      return current.pageCount
    },
    get sizes() {
      return current.sizes
    },
    async renderPage(index, canvas, pixelsPerUnit, renderOptions) {
      const doc = current
      try {
        return await guardRender(doc.renderPage(index, canvas, pixelsPerUnit, renderOptions), options.timeoutMs?.() ?? testHooks().renderTimeoutMs ?? RENDER_TIMEOUT_MS, timers)
      } catch (error) {
        const stale = doc !== current
        if (error instanceof RenderTimeout) {
          options.log("render-timeout", `page ${index + 1}, slot ${renderOptions?.slot ?? "view"}, ${error.message}`)
          if (!stale) void restart("render timeout")
        } else if (isWorkerFailure(error)) {
          options.log("worker-failure", error instanceof Error ? error.message : String(error))
          if (!stale) void restart("worker failure")
        }
        throw error
      }
    },
    outline: () => current.outline(),
    textItems: (index) => current.textItems(index),
    releasePage: (index) => current.releasePage(index),
    viewTransform: (index, turn) => current.viewTransform(index, turn),
    onRestart(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    async destroy() {
      dead = true
      listeners.clear()
      await current.destroy()
    },
  }
}
