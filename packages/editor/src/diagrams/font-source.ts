// Removes the network fallback from the source list of an Excalidraw font.
//
// Excalidraw builds each font source as "url(<local>) format('woff2'), url(https://esm.sh/...) format('woff2')".
// The second entry is a fallback that Excalidraw hard codes. WHY remove it: x-pdf ships the
// fonts, so a network host must never be asked (Q-A 2:1.5 line 10). Under the content
// security policy of the Mac app the entry also makes the browser log one error for each
// font, even when the first entry loads.
const NETWORK_FALLBACK = /,?\s*url\((["']?)https:\/\/esm\.sh\/[^)]*\)\s*(format\([^)]*\))?/g

export function stripFontFallback(source: string): string {
  const stripped = source.replace(NETWORK_FALLBACK, "").trim()
  // WHY keep the original when nothing is left: an empty source list is invalid.
  return stripped === "" ? source : stripped
}
