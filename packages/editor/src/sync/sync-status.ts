// The sync status line: "Synced", "Syncing" or "Offline".
//
// WHY only these three words: the user must see whether the other device
// gets the strokes. No other sync control is in the page.

export type SyncState = "synced" | "syncing" | "offline"

export const SYNC_LABELS: Record<SyncState, string> = { synced: "Synced", syncing: "Syncing", offline: "Offline" }

export function syncState(input: { connected: boolean; synced: boolean; busy: boolean }): SyncState {
  if (!input.connected) return "offline"
  return input.synced && !input.busy ? "synced" : "syncing"
}

export class SyncStatus {
  private value: SyncState = "offline"
  private readonly listeners = new Set<(state: SyncState) => void>()

  get state(): SyncState {
    return this.value
  }

  set(state: SyncState): void {
    if (state === this.value) return
    this.value = state
    for (const listener of this.listeners) listener(state)
  }

  // A status element that follows the state. Call the returned stop when the
  // element leaves the page. A compact element is a colored dot for the
  // toolbar (Q-A 13.4 line 2). It keeps the word in its title and its label.
  element(compact = false): { element: HTMLElement; stop: () => void } {
    const element = document.createElement("span")
    element.className = compact ? "sync-status compact" : "sync-status"
    element.setAttribute("role", "status")
    const show = (state: SyncState): void => {
      element.dataset["state"] = state
      if (compact) {
        element.title = SYNC_LABELS[state]
        element.setAttribute("aria-label", SYNC_LABELS[state])
      } else element.textContent = SYNC_LABELS[state]
    }
    show(this.value)
    this.listeners.add(show)
    return { element, stop: () => this.listeners.delete(show) }
  }
}
