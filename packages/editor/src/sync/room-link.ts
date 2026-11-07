import { WebsocketProvider } from "y-websocket"
import type * as Y from "yjs"

// The link of one Yjs document to its room on the hub, with y-websocket.
//
// - Reconnect: y-websocket waits 0.2 s, 0.4 s, 0.8 s and so on, up to 30 s.
//   reconnectNow() tries at once (the page became visible, or the network
//   came back).
// - WHY no BroadcastChannel: each device syncs only through the hub, so the
//   two paths of sync never differ.

export const MAX_BACKOFF_MS = 30_000

export interface LinkOptions {
  serverUrl: string // for example wss://my-mac.local:17028/sync
  WebSocketPolyfill?: typeof WebSocket
  // The start of the /files/ URLs, for example http://my-mac.local:17027.
  // Empty in a browser: the page origin is the hub. The Mac app sets it.
  filesBase?: string
}

export function syncServerUrl(location: Location): string {
  return `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/sync`
}

export class RoomLink {
  readonly provider: WebsocketProvider
  private readonly listeners = new Set<() => void>()
  // True after the hub closed the room for good (the PDF left the library).
  closed = false

  constructor(doc: Y.Doc, room: string, options: LinkOptions) {
    this.provider = new WebsocketProvider(options.serverUrl, room, doc, {
      connect: true,
      disableBc: true,
      maxBackoffTime: MAX_BACKOFF_MS,
      ...(options.WebSocketPolyfill ? { WebSocketPolyfill: options.WebSocketPolyfill } : {}),
    })
    const notify = (): void => {
      for (const listener of this.listeners) listener()
    }
    this.provider.on("status", notify)
    this.provider.on("sync", notify)
    this.provider.on("closed", () => {
      this.closed = true
      notify()
    })
  }

  get connected(): boolean {
    return this.provider.wsconnected
  }

  get synced(): boolean {
    return this.provider.wsconnected && this.provider.synced
  }

  get awareness(): WebsocketProvider["awareness"] {
    return this.provider.awareness
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  // Resolves true when the room synced, false after `timeoutMs` or a close.
  whenSynced(timeoutMs: number): Promise<boolean> {
    if (this.synced) return Promise.resolve(true)
    return new Promise((resolve) => {
      const done = (value: boolean): void => {
        clearTimeout(timer)
        stop()
        resolve(value)
      }
      const timer = setTimeout(() => done(false), timeoutMs)
      const stop = this.onChange(() => {
        if (this.synced) done(true)
        else if (this.closed) done(false)
      })
    })
  }

  reconnectNow(): void {
    if (this.closed || this.provider.wsconnected) return
    this.provider.disconnect()
    this.provider.connect()
  }

  // Waits until the socket sent every change, then closes the link.
  async destroy(timeoutMs = 2000): Promise<void> {
    const ws = this.provider.ws
    const end = Date.now() + timeoutMs
    while (ws && this.provider.wsconnected && ws.bufferedAmount > 0 && Date.now() < end) {
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    this.listeners.clear()
    this.provider.destroy()
  }
}
