// The bytes of the font of the text boxes (Noto Sans Regular, SIL Open Font
// License) and the font reader that the Export needs.
//
// WHY loaded only for an Export that has text: the font file is 600 KB and
// the reader is large. Most exports hold no text box. The service worker
// keeps both, so an Export works offline.

let cached: Promise<Uint8Array> | null = null

export function loadNoteFontBytes(): Promise<Uint8Array> {
  cached ??= fetch(new URL("../assets/fonts/NotoSans-Regular.ttf", import.meta.url))
    .then((response) => {
      if (!response.ok) throw new Error("The font of the text boxes did not load.")
      return response.arrayBuffer()
    })
    .then((buffer) => new Uint8Array(buffer))
    .catch((error: unknown) => {
      // WHY: a failed load must not stay in the cache.
      cached = null
      throw error
    })
  return cached
}
