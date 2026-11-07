// The pages that the user marked in the select mode of the Pages tab
// (Q-A 13.4 line 6). Pure code.
//
// WHY ids and not places: another device can add, move or delete a page while
// the user marks pages. A mark follows its page, and a mark of a page that is
// gone drops out.

export class PageSelection {
  private readonly marked = new Set<string>()

  get size(): number {
    return this.marked.size
  }

  has(id: string): boolean {
    return this.marked.has(id)
  }

  // Marks an unmarked page and unmarks a marked page. Returns the new state.
  toggle(id: string): boolean {
    if (this.marked.delete(id)) return false
    this.marked.add(id)
    return true
  }

  clear(): void {
    this.marked.clear()
  }

  // Drops the marks of pages that are no longer in the list.
  prune(existing: readonly { id: string }[]): void {
    const ids = new Set(existing.map((entry) => entry.id))
    for (const id of [...this.marked]) if (!ids.has(id)) this.marked.delete(id)
  }

  // The marked pages in view order.
  inOrder(entries: readonly { id: string }[]): string[] {
    return entries.filter((entry) => this.marked.has(entry.id)).map((entry) => entry.id)
  }
}
