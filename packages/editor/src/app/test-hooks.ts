// Switches that the browser checks set to force a fault.
//
// WHY: a real hang of the pdf.js worker only happens on an iPad under memory
// pressure. The check sets `window.__xPdfTest` to test the repair. Nothing in
// the page sets it, and the page shows nothing about it.

export interface PageTestHooks {
  // "hang": the pdf.js render never ends. "fail": it throws.
  fault?: "hang" | "fail" | null
  // The time limit of a render, in ms. It shortens the wait of the check.
  renderTimeoutMs?: number
  // True: the open diagram puts its editor on `window.__xPdfDiagram`, so the
  // check can read the scene and the view of the canvas (unit 4.8).
  diagramProbe?: boolean
  // The time in ms between two tries to send a waiting visual issue report. It shortens the wait of the check.
  issueRetryMs?: number
  // True: the page puts its file list data on `window.__xPdfLibrary`, so the
  // check can set the added and changed dates of a PDF (unit 4.13).
  // WHY: the date sort kinds need known dates, and an ink change needs a
  // real drawing and a wait for the change stamp.
  libraryProbe?: boolean
}

export function testHooks(): PageTestHooks {
  return (globalThis as { __xPdfTest?: PageTestHooks }).__xPdfTest ?? {}
}
