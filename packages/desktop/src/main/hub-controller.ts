import { serverPorts } from "../../../hub/src/config"
import { startHubServer, type HubServer } from "../../../hub/src/hub-server"
import { readTls } from "../../../hub/src/tls"
import type { HubState } from "../../../editor/src/host/host-api"
import { localHostName } from "./app-paths"

// The hub inside the Mac app, like x-editor in-process-hub.ts. The MacBook
// runs it (Q-A 2.5). It serves the iPad web app on the HTTPS port and the
// Mac apps on the plain port.
//
// WHY a failed start is not fatal (x-editor hub-auto-start.ts): another hub
// can hold the port, for example `pnpm editor`. Then this app is a client of
// that hub, and Settings, Sync shows the reason.

export interface HubPaths {
  dataDir: string
  tlsDir: string
  editorDir: string
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export class HubController {
  private server: HubServer | null = null
  private current: HubState = { running: false, error: null, ipadAddress: null }
  readonly ports = serverPorts()

  constructor(private readonly paths: HubPaths) {}

  get state(): HubState {
    return this.current
  }

  async start(): Promise<void> {
    if (this.server) return
    const tls = readTls(this.paths.tlsDir)
    if (!tls) {
      this.current = { running: false, ipadAddress: null, error: `The hub did not start: the TLS files are not in ${this.paths.tlsDir}. Run pnpm install-macs on this Mac. x-pdf works as a hub client.` }
      return
    }
    try {
      this.server = await startHubServer({ httpsPort: this.ports.https, httpPort: this.ports.http, dataDir: this.paths.dataDir, staticDir: this.paths.editorDir, tls })
      // WHY the local host name: the certificate of the hub holds it, and the
      // iPads find the Mac by it on the home Wi-Fi.
      const name = localHostName()
      this.current = { running: true, error: null, ipadAddress: name ? `https://${name}.local:${this.ports.https}` : null }
    } catch (error) {
      this.current = { running: false, ipadAddress: null, error: `The hub did not start: ${errorText(error)} x-pdf works as a hub client.` }
    }
  }

  async stop(): Promise<void> {
    const server = this.server
    this.server = null
    this.current = { running: false, error: null, ipadAddress: null }
    if (server) await server.close()
  }
}
