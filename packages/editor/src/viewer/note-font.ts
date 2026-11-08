// The font of the text boxes: Noto Sans Regular (src/assets/fonts, SIL Open
// Font License). WHY one font on the screen and in the Export: the line wraps
// must match (ink/text-layout.ts), and the text can be Vietnamese.
//
// The page loads the font with @font-face in style.css. A canvas draws with a
// font only when the font is loaded, so the first paint asks for it and the
// pages paint again when it arrives.

export const FONT_FAMILY = '"Noto Sans", "Helvetica Neue", Arial, sans-serif'

let state: "idle" | "loading" | "done" = "idle"
const listeners = new Set<() => void>()

// True when a canvas can draw the text box font now.
export function fontReady(): boolean {
  if (state === "done") return true
  if (state === "idle") {
    state = "loading"
    const finish = (): void => {
      state = "done"
      for (const listener of [...listeners]) listener()
    }
    // WHY both outcomes finish: a missing font file must not stop the text
    // from showing in a fallback font.
    if (typeof document === "undefined" || !document.fonts) finish()
    else void document.fonts.load('14px "Noto Sans"').then(finish, finish)
  }
  return false
}

// Calls `listener` once when the font is ready. Returns the function that
// removes it.
export function onFontReady(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
