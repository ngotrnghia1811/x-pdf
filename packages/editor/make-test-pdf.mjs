// Makes a small PDF with text, accents and an outline for the browser checks.
//
//   import { makeTestPdf } from "../packages/editor/make-test-pdf.mjs"
//   makeTestPdf({ pages: [{ lines: ["Chapter One"] }], outline: [{ title: "Chapter One", page: 1 }] })
//
// WHY a small writer: @cantoo/pdf-lib has no outline call. The checks need a PDF
// with a table of contents, with text for the search, and one with no text.
// - A page with no lines has no text. It has one drawn line.
// - An outline entry has a title, a page number from 1, and optional children.
// - The font is Helvetica with WinAnsi encoding, so an accent is one byte.

// `pages`: [{ lines: string[], width?, height? }]. The default size is Letter.
export function makeTestPdf({ pages, outline = [] }) {
  const objects = []
  const escape = (text) =>
    [...text]
      .map((ch) => {
        const code = ch.charCodeAt(0)
        if (ch === "(" || ch === ")" || ch === "\\") return `\\${ch}`
        return code > 127 ? `\\${code.toString(8).padStart(3, "0")}` : ch
      })
      .join("")
  // The numbers: 1 catalog, 2 pages, 3 font, then a page and a content stream for each page.
  const pageNumber = (i) => 4 + i * 2
  const outlineStart = 4 + pages.length * 2
  const flat = []
  const walk = (items, parent) => {
    const nodes = items.map((item) => ({ item, parent, children: [], number: 0 }))
    for (const node of nodes) {
      flat.push(node)
      node.children = walk(node.item.children ?? [], node)
    }
    return nodes
  }
  const roots = walk(outline, null)
  flat.forEach((node, index) => (node.number = outlineStart + 1 + index))
  const rootNumber = outlineStart
  const count = (node) => node.children.reduce((sum, child) => sum + 1 + count(child), 0)
  objects[0] = `<< /Type /Catalog /Pages 2 0 R${outline.length > 0 ? ` /Outlines ${rootNumber} 0 R` : ""} >>`
  objects[1] = `<< /Type /Pages /Kids [${pages.map((_, i) => `${pageNumber(i)} 0 R`).join(" ")}] /Count ${pages.length} >>`
  objects[2] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"
  pages.forEach((page, i) => {
    const width = page.width ?? 612
    const height = page.height ?? 792
    const text = page.lines.length === 0 ? "" : `BT /F1 24 Tf 72 ${height - 100} Td ${page.lines.map((line) => `(${escape(line)}) Tj 0 -36 Td`).join(" ")} ET`
    const content = text === "" ? "0.2 w 72 400 m 540 400 l S" : text
    objects[pageNumber(i) - 1] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources << /Font << /F1 3 0 R >> >> /Contents ${pageNumber(i) + 1} 0 R >>`
    objects[pageNumber(i)] = `<< /Length ${content.length} >>\nstream\n${content}\nendstream`
  })
  if (outline.length > 0) {
    objects[rootNumber - 1] = `<< /Type /Outlines /First ${roots[0].number} 0 R /Last ${roots[roots.length - 1].number} 0 R /Count ${flat.length} >>`
    const write = (siblings, parentNumber) => {
      siblings.forEach((node, index) => {
        const parts = [`/Title (${escape(node.item.title)})`, `/Parent ${parentNumber} 0 R`, `/Dest [${pageNumber(node.item.page - 1)} 0 R /Fit]`]
        if (index > 0) parts.push(`/Prev ${siblings[index - 1].number} 0 R`)
        if (index < siblings.length - 1) parts.push(`/Next ${siblings[index + 1].number} 0 R`)
        if (node.children.length > 0) parts.push(`/First ${node.children[0].number} 0 R /Last ${node.children[node.children.length - 1].number} 0 R /Count ${count(node)}`)
        objects[node.number - 1] = `<< ${parts.join(" ")} >>`
        write(node.children, node.number)
      })
    }
    write(roots, rootNumber)
  }
  let out = "%PDF-1.4\n"
  const offsets = []
  objects.forEach((body, index) => {
    offsets.push(out.length)
    out += `${index + 1} 0 obj\n${body}\nendobj\n`
  })
  const xref = out.length
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(out, "latin1")
}
