import { describe, expect, it } from "vitest"
import {
  badgeLabel,
  badgeText,
  watchUpdate,
  type ContainerLike,
  type RegistrationLike,
  type WorkerLike,
} from "../src/app/build-update"

// Small fakes of the browser objects.
function fakeWorker(state = "installing"): WorkerLike & { set(next: string): void } {
  const listeners: (() => void)[] = []
  const worker = {
    state,
    addEventListener: (_type: "statechange", listener: () => void) => listeners.push(listener),
    set(next: string) {
      worker.state = next
      for (const listener of listeners) listener()
    },
  }
  return worker
}

// `active` is the worker that serves pages now. A first visit has none.
function fakeRegistration(options: { waiting?: unknown; installing?: WorkerLike | null; active?: unknown } = {}) {
  const found: (() => void)[] = []
  let updates = 0
  let failUpdate = false
  const registration = {
    waiting: options.waiting ?? null,
    active: "active" in options ? options.active : {},
    installing: options.installing ?? null,
    addEventListener: (_type: "updatefound", listener: () => void) => found.push(listener),
    update: () => {
      updates += 1
      return failUpdate ? Promise.reject(new Error("offline")) : Promise.resolve(undefined)
    },
    fire: () => {
      for (const listener of found) listener()
    },
    updates: () => updates,
    failNext: () => (failUpdate = true),
  }
  return registration satisfies RegistrationLike & Record<string, unknown>
}

function fakeContainer(): ContainerLike & { change(): void } {
  const listeners: (() => void)[] = []
  return {
    addEventListener: (_type: "controllerchange", listener: () => void) => listeners.push(listener),
    change: () => {
      for (const listener of listeners) listener()
    },
  }
}

describe("the text of the build badge", () => {
  it("shows only the commit when no build waits", () => {
    expect(badgeText("414cbbd", false)).toBe("414cbbd")
    expect(badgeLabel("414cbbd", false)).toBe("Build 414cbbd")
  })

  it("adds update ready and the user step when a build waits", () => {
    expect(badgeText("414cbbd", true)).toBe("414cbbd, update ready")
    expect(badgeLabel("414cbbd", true)).toBe("Build 414cbbd, update ready. Close x-pdf fully and open it again.")
  })
})

describe("the watch for a waiting build", () => {
  it("reports false at start when nothing waits", () => {
    const seen: boolean[] = []
    watchUpdate(fakeContainer(), fakeRegistration(), (waiting) => seen.push(waiting))
    expect(seen).toEqual([false])
  })

  it("reports true at start when a worker already waits", () => {
    const seen: boolean[] = []
    watchUpdate(fakeContainer(), fakeRegistration({ waiting: {} }), (waiting) => seen.push(waiting))
    expect(seen).toEqual([true])
  })

  it("reports true when a new worker installs beside an active worker", () => {
    const seen: boolean[] = []
    const registration = fakeRegistration()
    watchUpdate(fakeContainer(), registration, (waiting) => seen.push(waiting))
    const worker = fakeWorker()
    registration.installing = worker
    registration.fire()
    worker.set("installing")
    expect(seen).toEqual([false])
    registration.waiting = worker
    worker.set("installed")
    expect(seen).toEqual([false, true])
  })

  it("does not report an update for the first worker of a first visit, also while it waits for a moment", () => {
    const seen: boolean[] = []
    const registration = fakeRegistration({ active: null })
    const container = fakeContainer()
    watchUpdate(container, registration, (waiting) => seen.push(waiting))
    const worker = fakeWorker()
    registration.installing = worker
    registration.fire()
    // The browser sets "waiting" for a moment before the first worker activates.
    registration.waiting = worker
    worker.set("installed")
    registration.waiting = null
    registration.active = worker
    worker.set("activated")
    container.change()
    expect(seen).toEqual([false])
  })

  it("follows a worker that already installs at start", () => {
    const seen: boolean[] = []
    const worker = fakeWorker()
    const registration = fakeRegistration({ installing: worker })
    watchUpdate(fakeContainer(), registration, (waiting) => seen.push(waiting))
    registration.waiting = worker
    worker.set("installed")
    expect(seen).toEqual([false, true])
  })

  it("keeps the update state when the waiting worker takes over", () => {
    const seen: boolean[] = []
    const registration = fakeRegistration({ waiting: {} })
    const container = fakeContainer()
    watchUpdate(container, registration, (waiting) => seen.push(waiting))
    registration.waiting = null
    container.change()
    expect(seen).toEqual([true])
  })

  it("tells the browser to look for a new file on check, and ignores a failure", async () => {
    const registration = fakeRegistration()
    const watch = watchUpdate(fakeContainer(), registration, () => undefined)
    watch.check()
    expect(registration.updates()).toBe(1)
    registration.failNext()
    watch.check()
    await Promise.resolve()
    expect(registration.updates()).toBe(2)
  })
})
