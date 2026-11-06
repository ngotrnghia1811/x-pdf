// The setup page on plain HTTP (port 17027). An iPad that does not trust the
// CA yet cannot open the HTTPS page. It opens this page first, installs the CA
// file, and then follows the link to the HTTPS page.
//
// The CA file is public. The private key of the CA never leaves the Mac.
//
// The menu names come from Apple support articles, as in x-editor:
// - "Install a configuration profile on your iPhone, iPad, or Apple Vision Pro"
//   (https://support.apple.com/en-us/102400)
// - "Trust manually installed certificate profiles in iOS, iPadOS, and visionOS"
//   (https://support.apple.com/en-us/102390)

export const CA_DER_PATH = "/ca.crt"
export const CA_PEM_PATH = "/ca.pem"
// WHY this type: Safari on iPadOS offers a file of this type as a profile to install.
export const CA_CONTENT_TYPE = "application/x-x509-ca-cert"

export interface SetupInfo {
  httpsUrls: string[]
  caCommonName: string | null
  caFingerprint: string | null
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
}

export function setupPageHtml(info: SetupInfo): string {
  const links = info.httpsUrls.map((url) => `<a href="${escapeHtml(url)}">${escapeHtml(url)}</a>`).join(" or ")
  const trustName = info.caCommonName ? `<strong>${escapeHtml(info.caCommonName)}</strong>` : "the mkcert certificate"
  const steps = [
    "Connect the iPad to the same Wi-Fi network as this Mac.",
    `If the iPad has the x-editor certificate already, skip to step 9. It is the same certificate.`,
    `Tap <a href="${CA_DER_PATH}">Download the certificate</a>.`,
    "When Safari asks to download a configuration profile, tap <strong>Allow</strong>, then tap <strong>Close</strong>.",
    "Open the <strong>Settings</strong> app.",
    "Tap <strong>Profile Downloaded</strong>, below your name. Do this within 8 minutes.",
    "Tap <strong>Install</strong> in the upper-right corner. Enter the passcode of the iPad. Tap <strong>Install</strong> again, then tap <strong>Done</strong>.",
    `Tap <strong>General</strong>, then <strong>About</strong>, then <strong>Certificate Trust Settings</strong>. Turn on the switch for ${trustName}. Tap <strong>Continue</strong>.`,
    `Open Safari and go to ${links}.`,
  ]
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>x-pdf pen test: iPad setup</title>
    <style>
      body { font: 17px/1.5 -apple-system, "Segoe UI", Helvetica, Arial, sans-serif; margin: 2rem auto; max-width: 42rem; padding: 0 1rem; color: #1d1d1f; }
      li { margin: 0.5rem 0; }
      .note { color: #555; font-size: 15px; }
    </style>
  </head>
  <body>
    <h1>x-pdf pen test: iPad setup</h1>
    <p>The pen test page uses HTTPS. The iPad must trust the certificate of this Mac first.</p>
    <ol>
${steps.map((step) => `      <li>${step}</li>`).join("\n")}
    </ol>
    <p class="note">Direct file links: <a href="${CA_PEM_PATH}">${CA_PEM_PATH}</a> (PEM) and <a href="${CA_DER_PATH}">${CA_DER_PATH}</a> (DER).</p>
    ${info.caFingerprint ? `<p class="note">SHA-256 fingerprint of the certificate: <code>${escapeHtml(info.caFingerprint)}</code></p>` : ""}
    <p class="note">Any device on this Wi-Fi that trusts the certificate can open the pen test page and send a log to this Mac.</p>
  </body>
</html>
`
}
