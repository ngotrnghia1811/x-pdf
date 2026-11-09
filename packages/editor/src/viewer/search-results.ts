import { rowWindow, type SearchRow } from "../search/search-rows"

// WHY fixed row heights: hundreds of matches need only a few DOM buttons.
export class SearchResults {
  readonly element = document.createElement("div")
  private readonly space = document.createElement("div")
  private rows: readonly SearchRow[] = []
  private current = -1
  private readonly resize: ResizeObserver

  constructor(private readonly select: (row: SearchRow) => void) {
    this.element.className = "search-results"
    this.element.setAttribute("role", "list")
    this.element.setAttribute("aria-label", "Search matches")
    this.space.className = "search-results-space"
    this.element.append(this.space)
    this.element.addEventListener("scroll", () => this.paint(), { passive: true })
    this.resize = new ResizeObserver(() => this.paint())
    this.resize.observe(this.element)
  }

  show(rows: readonly SearchRow[], current: number): void {
    const moved = this.current !== current
    this.rows = rows
    this.current = current
    this.element.hidden = rows.length === 0
    this.element.dataset["total"] = String(rows.length)
    if (moved && current >= 0) {
      const top = current * this.rowHeight
      if (top < this.element.scrollTop) this.element.scrollTop = top
      else if (top + this.rowHeight > this.element.scrollTop + this.element.clientHeight) this.element.scrollTop = top + this.rowHeight - this.element.clientHeight
    }
    this.paint()
  }

  private get rowHeight(): number { return 4.5 * Number.parseFloat(getComputedStyle(this.element).fontSize) }

  private paint(): void {
    const height = this.rowHeight
    const window = rowWindow(this.rows.length, this.element.scrollTop, this.element.clientHeight, height)
    this.space.style.height = `${this.rows.length * height}px`
    const buttons: HTMLElement[] = []
    for (let i = window.start; i < window.end; i++) {
      const row = this.rows[i]
      if (!row) continue
      const button = document.createElement("button")
      button.type = "button"
      button.className = "search-result"
      button.dataset["index"] = String(i)
      button.dataset["pageId"] = row.pageId
      button.style.top = `${i * height}px`
      button.setAttribute("aria-current", String(i === this.current))
      button.setAttribute("aria-posinset", String(i + 1))
      button.setAttribute("aria-setsize", String(this.rows.length))
      const page = document.createElement("span")
      page.className = "search-result-page"
      page.textContent = `Page ${row.pageNumber}`
      const line = document.createElement("span")
      line.className = "search-result-text"
      const before = document.createElement("span")
      before.className = "search-result-before"
      before.textContent = row.before
      const mark = document.createElement("mark")
      mark.textContent = row.match
      const after = document.createElement("span")
      after.className = "search-result-after"
      after.textContent = row.after
      line.append(before, mark, after)
      button.append(page, line)
      button.addEventListener("click", () => { button.blur(); this.select(row) })
      buttons.push(button)
    }
    this.space.replaceChildren(...buttons)
  }

  destroy(): void { this.resize.disconnect() }
}
