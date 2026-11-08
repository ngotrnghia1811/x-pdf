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
}

export function testHooks(): PageTestHooks {
  return (globalThis as { __xPdfTest?: PageTestHooks }).__xPdfTest ?? {}
}
