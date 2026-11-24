// Part B of unit 4.12: the build commit at the right end of each top bar.
// WHY: the user must see that the iPad runs the newest build (Q-A 2:12.1, Q-A 2:14.3).
// The badge is a span, not a button. It stays out of the button rules of the bars and the pen tap code.

import { badgeLabel, badgeText } from "./build-update"

const CLASS = "build-badge"

let waiting = false
let toast: (text: string) => void = () => undefined

// The first call gives the badge its toast function. The toast shows the full sentence after a tap.
export function startBuildBadge(show: (text: string) => void): void {
  toast = show
}

function commit(): string {
  return typeof __X_PDF_COMMIT__ === "string" ? __X_PDF_COMMIT__ : "unknown"
}

function paint(badge: HTMLElement): void {
  badge.textContent = badgeText(commit(), waiting)
  const label = badgeLabel(commit(), waiting)
  badge.setAttribute("aria-label", label)
  badge.title = label
  if (waiting) badge.dataset["update"] = "ready"
  else delete badge.dataset["update"]
}

// Every badge on the page changes at once. A longer text can need a new fit.
export function setBuildUpdate(next: boolean): void {
  waiting = next
  for (const badge of document.querySelectorAll<HTMLElement>(`.${CLASS}`)) {
    paint(badge)
    fitBuildBadge(badge)
  }
}

export function makeBuildBadge(): HTMLElement {
  const badge = document.createElement("span")
  badge.className = CLASS
  // WHY role "note": it takes a label. The diagram bar already has a "status" span (Q-A 2:14.3).
  badge.setAttribute("role", "note")
  // WHY hidden at first: the fit shows it after it measured the bar. The bar never jumps.
  badge.hidden = true
  paint(badge)
  badge.addEventListener("click", () => toast(badge.getAttribute("aria-label") ?? ""))
  return badge
}

const BUTTONS = "button, [role='button'], label.bar-button"

function buttonRects(host: HTMLElement): DOMRect[] {
  return [...host.querySelectorAll<HTMLElement>(BUTTONS)].filter((el) => el.offsetParent !== null).map((el) => el.getBoundingClientRect())
}

// WHY: the badge hides first and a button never moves (Q-A 2:14.3 line 1).
// The badge is the last item of its bar. A bar that wraps (the PDF bar) puts it on a row of its own
// when the row is full, so no button changes its row. A bar that does not wrap (the list bar and the
// diagram bar) can run out of room. The rule: show the badge. If any button then sits in another row
// or past the right edge of the bar, or the badge itself sticks out, hide the badge again.
export function fitBuildBadge(badge: HTMLElement): void {
  const host = badge.closest<HTMLElement>(".view-bar, .list-bar, .diagram-bar")
  if (!host) return
  badge.hidden = true
  delete badge.dataset["row"]
  const before = buttonRects(host)
  badge.hidden = false
  const after = buttonRects(host)
  const bar = host.getBoundingClientRect()
  const own = badge.getBoundingClientRect()
  const moved = before.length !== after.length || before.some((rect, i) => Math.abs(rect.top - (after[i]?.top ?? 0)) > 1)
  const pushed = after.some((rect) => rect.right > bar.right + 1)
  const out = own.right > bar.right + 1 || own.left < bar.left - 1
  if (moved || pushed || out) {
    badge.hidden = true
    return
  }
  // A badge on a row of its own sits at the right end, like the badge that follows the last button.
  const lowest = Math.max(0, ...after.map((rect) => rect.bottom))
  if (own.top >= lowest - 1) badge.dataset["row"] = "own"
}

const queued = new WeakSet<HTMLElement>()

// Fit in the next frame. A call while one waits does nothing.
export function requestFit(badge: HTMLElement): void {
  if (queued.has(badge)) return
  queued.add(badge)
  requestAnimationFrame(() => {
    queued.delete(badge)
    if (badge.isConnected) fitBuildBadge(badge)
  })
}

// Fit now, and again each time the bar changes its size (a turn, a resize, a tool with more buttons).
export function watchBuildBadge(badge: HTMLElement, host: HTMLElement): void {
  // The element has no parent yet when the caller makes it. The first frame comes after the append.
  requestFit(badge)
  if (typeof ResizeObserver !== "undefined") new ResizeObserver(() => requestFit(badge)).observe(host)
}
