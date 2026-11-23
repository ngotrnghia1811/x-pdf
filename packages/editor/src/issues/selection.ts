import { areaOf, clampPoint, isTooSmall, type Area, type Point } from "./issue-model"

// The drag that selects the area of a visual issue (Q-A 2:10.3 line 2). Pure code.
//
// - A press starts a drag. A move grows it. A release ends it.
// - An area under 16 x 16 px takes no picture. The tool then waits for a new drag.
// - Esc drops a drag that runs. With no drag, Esc stops the selection.

export type EscapeOutcome = "dropped" | "stopped"

export class Selection {
  private start: Point | null = null
  private end: Point | null = null

  constructor(
    private readonly width: () => number,
    private readonly height: () => number,
  ) {}

  get dragging(): boolean {
    return this.start !== null
  }

  // The rectangle to show, or null when no drag runs.
  get area(): Area | null {
    return this.start && this.end ? areaOf(this.start, this.end) : null
  }

  press(point: Point): void {
    const at = clampPoint(point, this.width(), this.height())
    this.start = at
    this.end = at
  }

  move(point: Point): void {
    if (this.start) this.end = clampPoint(point, this.width(), this.height())
  }

  // The area to take a picture of, or null for a click, a short drag or no drag.
  release(point: Point): Area | null {
    if (!this.start) return null
    this.move(point)
    const area = this.area
    this.start = null
    this.end = null
    return area && !isTooSmall(area) ? area : null
  }

  // A pointer that the system took away drops the drag too.
  cancel(): void {
    this.start = null
    this.end = null
  }

  escape(): EscapeOutcome {
    if (this.start) {
      this.cancel()
      return "dropped"
    }
    return "stopped"
  }
}
