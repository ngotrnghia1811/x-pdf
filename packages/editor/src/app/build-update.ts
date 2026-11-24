// Part B of unit 4.12: the text of the build badge and the watch for a waiting build.
// WHY: the user must see that the iPad runs the newest build (Q-A 2:12.1, Q-A 2:14.3).
// This file holds no DOM. The browser objects come in through small interfaces, so a test can fake them.

export const UPDATE_SENTENCE = "Close x-pdf fully and open it again."

// The text on the top bar. Line 1 of the accepted default shows the commit only.
// Line 2 adds "update ready" when a newer build waits.
export function badgeText(commit: string, waiting: boolean): string {
  return waiting ? `${commit}, update ready` : commit
}

// The label for a screen reader, and the sentence of the toast after a tap.
export function badgeLabel(commit: string, waiting: boolean): string {
  return waiting ? `Build ${commit}, update ready. ${UPDATE_SENTENCE}` : `Build ${commit}`
}

export interface WorkerLike {
  state: string
  addEventListener(type: "statechange", listener: () => void): void
}

export interface RegistrationLike {
  // The worker that waits for the old pages to close.
  waiting: unknown
  // The worker that serves pages now. A first visit has none until the first worker activates.
  active: unknown
  installing: WorkerLike | null
  addEventListener(type: "updatefound", listener: () => void): void
  update(): Promise<unknown>
}

export interface ContainerLike {
  addEventListener(type: "controllerchange", listener: () => void): void
}

export interface UpdateWatch {
  // Ask the browser to look for a new service worker file now.
  check(): void
}

// Reports true when a newer build waits for the old pages to close.
// WHY no skipWaiting and no reload: an open page keeps the files of its own build,
// and a reload could drop work (service-worker-source.ts line 8, Q-A 2:14.3).
export function watchUpdate(
  container: ContainerLike,
  registration: RegistrationLike,
  onChange: (waiting: boolean) => void,
): UpdateWatch {
  // WHY sticky: when the waiting worker takes over, this page still runs the old files.
  let sawUpdate = false
  let last: boolean | null = null
  const report = (): void => {
    // WHY "active": the first worker of a first visit also passes through "waiting" for a moment.
    // It has no older worker beside it, so it is no update. A real update has an active worker.
    const isNew = registration.waiting !== null && registration.waiting !== undefined
    const hasOlder = registration.active !== null && registration.active !== undefined
    if (isNew && hasOlder) sawUpdate = true
    if (sawUpdate === last) return
    last = sawUpdate
    onChange(sawUpdate)
  }
  const followed = new WeakSet<WorkerLike>()
  const follow = (worker: WorkerLike | null): void => {
    if (!worker || followed.has(worker)) return
    followed.add(worker)
    worker.addEventListener("statechange", report)
  }
  registration.addEventListener("updatefound", () => follow(registration.installing))
  follow(registration.installing)
  // WHY: a page that opens while a build waits must show it at once.
  report()
  // WHY: the first worker claims the page. That is no update, and report() keeps false.
  container.addEventListener("controllerchange", report)
  return {
    check: () => {
      registration.update().then(report, () => undefined)
    },
  }
}
