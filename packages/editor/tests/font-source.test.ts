import { describe, expect, it } from "vitest"
import { stripFontFallback } from "../src/diagrams/font-source"

describe("stripFontFallback", () => {
  it("removes the esm.sh entry and keeps the local one", () => {
    const source = "url(x-pdf://app/excalidraw-assets/fonts/Cascadia/CascadiaCode-Regular.woff2) format('woff2'), url(https://esm.sh/@excalidraw/excalidraw@0.18.1/dist/prod/fonts/Cascadia/CascadiaCode-Regular.woff2) format('woff2')"
    expect(stripFontFallback(source)).toBe("url(x-pdf://app/excalidraw-assets/fonts/Cascadia/CascadiaCode-Regular.woff2) format('woff2')")
  })

  it("keeps a list that has no network entry", () => {
    const source = "url(https://localhost:17028/excalidraw-assets/fonts/Nunito/a.woff2) format('woff2')"
    expect(stripFontFallback(source)).toBe(source)
  })

  it("keeps a data address", () => {
    const source = "url(data:font/woff2;base64,AAAA) format('woff2')"
    expect(stripFontFallback(source)).toBe(source)
  })

  it("keeps the original when only the network entry exists", () => {
    const source = "url(https://esm.sh/@excalidraw/excalidraw@0.18.1/dist/prod/fonts/a.woff2) format('woff2')"
    expect(stripFontFallback(source)).toBe(source)
  })

  it("handles a quoted address and no format part", () => {
    expect(stripFontFallback('url("./a.woff2"), url("https://esm.sh/x/a.woff2")')).toBe('url("./a.woff2")')
  })
})
