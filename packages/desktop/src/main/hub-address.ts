import type { DesktopSettings, HostConfig } from "../../../editor/src/host/host-api"

// The hub address of the page in the Mac app.
//
// WHY the plain port: the Macs do not trust the mkcert CA, so the page uses
// http and ws on the hub's HTTP port, like x-editor desktop on 17017.
// WHY 127.0.0.1 when the hub runs here: it needs no name lookup and works
// with no Wi-Fi. If another hub holds the port (`pnpm editor`), the page
// reaches that hub on the same address.

export function hubHost(settings: DesktopSettings, plainPort: number): string {
  if (settings.runHub) return `127.0.0.1:${plainPort}`
  return /:\d+$/.test(settings.hubAddress) ? settings.hubAddress : `${settings.hubAddress}:${plainPort}`
}

export function hostConfig(settings: DesktopSettings, plainPort: number): HostConfig {
  const host = hubHost(settings, plainPort)
  return { hubHttp: `http://${host}`, hubWs: `ws://${host}/sync` }
}
