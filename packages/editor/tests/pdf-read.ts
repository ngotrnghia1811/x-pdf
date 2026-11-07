import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs"

// Reads a PDF back with pdf.js, for the export tests. WHY pdf.js and not
// @cantoo/pdf-lib: the app shows the export with pdf.js, so a test that reads
// it with pdf.js sees what the user sees.

export interface PageFacts {
  width: number
  height: number
  rotate: number
  text: string
  // The names of the drawing operators on the page. A path shows as
  // "constructPath" and then "paint:fill" or "paint:stroke" (pdf.js 6 joins them).
  operators: string[]
  // The number of numbers in all the paths of the page.
  pathLength: number
  transform: number[]
}

export interface PdfFacts {
  pages: PageFacts[]
  outline: { title: string; page: number | null }[]
}

export async function readPdf(bytes: Uint8Array): Promise<PdfFacts> {
  const task = pdfjs.getDocument({ data: bytes.slice(), verbosity: 0, useSystemFonts: false })
  const doc = await task.promise
  const names = new Map<number, string>(Object.entries(pdfjs.OPS).map(([name, code]) => [code as number, name]))
  const pages: PageFacts[] = []
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n)
    const viewport = page.getViewport({ scale: 1 })
    const content = await page.getTextContent()
    const list = await page.getOperatorList()
    const operators: string[] = []
    let pathLength = 0
    list.fnArray.forEach((code, index) => {
      operators.push(names.get(code) ?? String(code))
      if (code === pdfjs.OPS.constructPath) {
        const args = list.argsArray[index] as [number, ArrayLike<number>[]]
        operators.push(`paint:${names.get(args[0]) ?? args[0]}`)
        pathLength += args[1].reduce((sum, part) => sum + part.length, 0)
      }
    })
    pages.push({
      width: viewport.width,
      height: viewport.height,
      rotate: page.rotate,
      text: content.items.map((item) => ("str" in item ? item.str : "")).join(" "),
      operators,
      pathLength,
      transform: [...viewport.transform],
    })
  }
  const outline: PdfFacts["outline"] = []
  const walk = async (items: { title: string; dest: unknown; items: unknown[] }[]): Promise<void> => {
    for (const item of items) {
      const dest = typeof item.dest === "string" ? await doc.getDestination(item.dest) : (item.dest as unknown[] | null)
      const ref = dest?.[0]
      outline.push({ title: item.title, page: ref && typeof ref === "object" ? (await doc.getPageIndex(ref as { num: number; gen: number })) + 1 : null })
      await walk(item.items as typeof items)
    }
  }
  await walk(((await doc.getOutline()) ?? []) as { title: string; dest: unknown; items: unknown[] }[])
  await task.destroy()
  return { pages, outline }
}
