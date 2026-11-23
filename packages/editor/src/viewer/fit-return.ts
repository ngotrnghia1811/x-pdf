// The place that a second tap on Fit width goes back to (Q-A 25.6, Q-A 2:8.7 line 3).
//
// WHY only zoom and left: the old zoom and the sideways scroll stay true after the user scrolls
// at the fit zoom. The scroll top does not. It named pixels of the old layout, so after a scroll
// of 10 pages the return jumped to the old page. The return now keeps the page that the user
// looks at (page-anchor.ts), at the old zoom.
export interface FitPlace { zoom: number; left: number }

// WHY per column: a return belongs to this open PDF only (Q-A 25.6).
export class FitReturn {
  private place: FitPlace | null = null
  get available(): boolean { return this.place !== null }
  clear(): void { this.place = null }
  tap(current: FitPlace): FitPlace | null {
    if (this.place && Math.abs(current.zoom - 1) < 1e-4) {
      const place = this.place
      this.clear()
      return place
    }
    this.place = { ...current }
    return null
  }
}

export interface SpotText { page: number; spot: number }

// One line for the client log: what a tap on Fit width did (Q-A 2:8.7 line 3). Zoom, the page
// and the spot in the page before and after. No page content.
export function fitLogText(returned: boolean, from: number, to: number, before: SpotText, after: SpotText): string {
  const number = (value: number): string => value.toFixed(2)
  const spot = (at: SpotText): string => `page ${at.page} spot ${number(at.spot)}`
  return `${returned ? "return" : "fit"} zoom ${number(from)} -> ${number(to)}, ${spot(before)} -> ${spot(after)}`
}
