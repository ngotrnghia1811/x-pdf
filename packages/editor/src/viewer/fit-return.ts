export interface FitPlace { zoom: number; top: number; left: number }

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
