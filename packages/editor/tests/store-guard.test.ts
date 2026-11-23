import "fake-indexeddb/auto"
import { afterEach, describe, expect, it } from "vitest"
import { openStoredDoc } from "../src/storage/yjs-stores"
import type { PageEnv } from "../src/storage/store-guard"

// A page that the test controls, and a log.
function fakePage() {
  let visible = true
  let shown = (): void => {}
  let hidden = (): void => {}
  let timers: { run: () => void }[] = []
  const lines: string[] = []
  const env: PageEnv = {
    visible: () => visible,
    setTimer(run) {
      const entry = { run }
      timers.push(entry)
      return () => {
        timers = timers.filter((timer) => timer !== entry)
      }
    },
    listen(onShown, onHidden) {
      shown = onShown
      hidden = onHidden
      return () => {
        shown = () => {}
        hidden = () => {}
      }
    },
  }
  return {
    env,
    lines,
    log: (text: string) => lines.push(text),
    show() {
      visible = true
      shown()
    },
    hide() {
      visible = false
      hidden()
    },
    fireTimers() {
      const due = timers
      timers = []
      for (const timer of due) timer.run()
    },
  }
}

// WHY an abort after the add: the browser stops the transaction after a refused add
// (the error comes later, as an event). A throw in `add` would not stop it.
const add = IDBObjectStore.prototype.add
let refuse = false
IDBObjectStore.prototype.add = function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore["add"]>) {
  const request = add.apply(this, args)
  if (refuse && this.name === "updates") this.transaction.abort()
  return request
}

// Unhandled rejections of the library are the fault that the guard repairs.
const quiet = (): void => {}
process.on("unhandledRejection", quiet)

async function until(check: () => boolean | Promise<boolean>, what: string): Promise<void> {
  for (let i = 0; i < 200; i++) {
    if (await check()) return
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error(`Waited too long for ${what}`)
}

let counter = 0
const dbName = (): string => `x-pdf-ink-guard-${++counter}`

afterEach(() => {
  refuse = false
})

describe("the store guard", () => {
  it("keeps an update that the browser refuses, and writes it when the page shows again", async () => {
    const page = fakePage()
    const name = dbName()
    const first = await openStoredDoc(name, page)
    first.doc.getMap("m").set("a", 1)
    await new Promise((resolve) => setTimeout(resolve, 30))
    page.hide()
    refuse = true
    first.doc.getMap("m").set("b", 2)
    await until(() => page.lines.some((line) => line.includes("write failed")), "the failure line")
    page.fireTimers()
    await until(() => page.lines.some((line) => line.includes("retry failed")), "the failed retry")
    expect(first.doc.getMap("m").get("b")).toBe(2)
    refuse = false
    page.show()
    await until(() => page.lines.some((line) => line.includes("retry ok")), "the good retry")
    await first.close()
    const second = await openStoredDoc(name, page)
    expect(second.doc.getMap("m").toJSON()).toEqual({ a: 1, b: 2 })
    await second.close()
  })

  it("loses the update with no guard (the old behavior)", async () => {
    const name = dbName()
    const { IndexeddbPersistence } = await import("y-indexeddb")
    const Y = await import("yjs")
    const doc = new Y.Doc()
    const persistence = new IndexeddbPersistence(name, doc)
    await persistence.whenSynced
    refuse = true
    doc.getMap("m").set("b", 2)
    await new Promise((resolve) => setTimeout(resolve, 50))
    refuse = false
    await persistence.destroy()
    doc.destroy()
    const again = new Y.Doc()
    const reread = new IndexeddbPersistence(name, again)
    await reread.whenSynced
    expect(again.getMap("m").get("b")).toBeUndefined()
    await reread.destroy()
  })

  it("keeps a document open at close while a write is missing, then closes it", async () => {
    const page = fakePage()
    const name = dbName()
    const first = await openStoredDoc(name, page)
    refuse = true
    first.doc.getMap("m").set("b", 2)
    await until(() => page.lines.some((line) => line.includes("write failed")), "the failure line")
    await first.close()
    expect(page.lines.some((line) => line.includes("retry failed"))).toBe(true)
    refuse = false
    page.show()
    await until(() => page.lines.some((line) => line.includes("retry ok")), "the good retry after the close")
    await new Promise((resolve) => setTimeout(resolve, 30))
    const second = await openStoredDoc(name, page)
    expect(second.doc.getMap("m").get("b")).toBe(2)
    await second.close()
  })

  it("logs no line while every write works", async () => {
    const page = fakePage()
    const stored = await openStoredDoc(dbName(), page)
    for (let i = 0; i < 20; i++) stored.doc.getMap("m").set(`k${i}`, i)
    await new Promise((resolve) => setTimeout(resolve, 50))
    page.hide()
    page.show()
    await stored.close()
    expect(page.lines).toEqual([])
  })
})
