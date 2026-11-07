// Which page origins can use the sync socket and the file routes, adapted
// from x-editor origin-policy.ts.
//
// WHY: a web page on another site must not read or change the PDFs and the
// ink. Only the x-pdf page on this hub, by name or by address, gets in.
// A request with no Origin header is not from a web page (for example the
// Node tests), so it passes.

export interface OriginRule {
  // The host names and addresses of the hub, in lower case.
  hosts: () => string[]
  // The HTTPS port of the page.
  port: number
}

// The origin of the page in the Mac app. The app serves its own copy of the
// editor under this scheme.
export const APP_ORIGIN = "x-pdf://app"

// The rule of the plain HTTP port.
// WHY only the app: the Macs do not trust the mkcert CA, so the Mac app uses
// the plain port. A web page on this port has no certificate check, so no
// web origin gets in. Requests with no Origin header pass, as on HTTPS.
export function isAllowedPlainOrigin(origin: string | undefined): boolean {
  return origin === undefined || origin === APP_ORIGIN
}

export function isAllowedOrigin(origin: string | undefined, rule: OriginRule): boolean {
  if (origin === undefined) return true
  let url: URL
  try {
    url = new URL(origin)
  } catch {
    return false
  }
  if (url.protocol !== "https:") return false
  if (Number(url.port || "443") !== rule.port) return false
  return rule.hosts().includes(url.hostname.toLowerCase())
}
