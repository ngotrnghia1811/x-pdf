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
