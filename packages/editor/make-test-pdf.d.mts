// The types of make-test-pdf.mjs, for the unit tests.
export interface TestPage {
  lines: string[]
  width?: number
  height?: number
}

export interface TestOutlineItem {
  title: string
  page: number
  children?: TestOutlineItem[]
}

export function makeTestPdf(input: { pages: TestPage[]; outline?: TestOutlineItem[] }): Buffer
