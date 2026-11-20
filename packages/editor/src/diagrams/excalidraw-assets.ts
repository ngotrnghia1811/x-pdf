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
