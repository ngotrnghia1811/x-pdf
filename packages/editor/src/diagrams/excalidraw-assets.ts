import { stripFontFallback } from "./font-source"

// Tells Excalidraw where its fonts are. This module must run before Excalidraw.
//
// WHY: by default Excalidraw loads a font from its own folder, and it falls
// back to https://esm.sh when that fails. x-pdf copies the fonts to
// /excalidraw-assets/fonts/ at build time (vite.config.ts), so no font comes
// from a network host, and diagrams work offline.
//
// WHY an absolute address: the Mac app serves the page from x-pdf://app/. The
// address must name that origin, and a plain "/..." path would not.

;(window as unknown as { EXCALIDRAW_ASSET_PATH?: string }).EXCALIDRAW_ASSET_PATH = new URL("/excalidraw-assets/", document.baseURI).href

// WHY a wrapper: the esm.sh address is a fixed entry of Excalidraw, so only the font
// constructor can drop it. A source that is not text (pdf.js passes bytes) goes through as is.
const NativeFontFace = window.FontFace
if (!(NativeFontFace as unknown as { xPdfWrapped?: boolean }).xPdfWrapped) {
  class LocalFontFace extends NativeFontFace {
    static xPdfWrapped = true
    constructor(family: string, source: ConstructorParameters<typeof FontFace>[1], descriptors?: FontFaceDescriptors) {
      super(family, typeof source === "string" ? stripFontFallback(source) : source, descriptors)
    }
  }
  window.FontFace = LocalFontFace
}
