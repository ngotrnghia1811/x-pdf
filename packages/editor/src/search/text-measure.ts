// The width of a text in a sans font, for the marks of search and Select text.
//
// WHY: pdf.js gives the width of a whole text run, not of each letter. Equal
// letter widths put the edge of a mark inside a word ("g" of "gamma" left
// out). A sans font measure splits the run much closer to the real letters.
// The result is a ratio inside the run, so the font size does not matter.

export type MeasureText = (text: string) => number

let context: CanvasRenderingContext2D | null | undefined

export function measureText(text: string): number {
  if (context === undefined) {
    const canvas = document.createElement("canvas")
    canvas.width = 1
    canvas.height = 1
    context = canvas.getContext("2d")
    if (context) context.font = "100px Helvetica, Arial, sans-serif"
  }
  return context ? context.measureText(text).width : text.length
}
