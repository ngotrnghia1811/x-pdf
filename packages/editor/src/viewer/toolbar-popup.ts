// WHY shared: floating color and size controls must stay inside the window (Q-A 25.7).
export function placeToolbarPopup(box: HTMLElement, anchor: HTMLElement): void {
  const rect = anchor.getBoundingClientRect()
  const width = box.offsetWidth
  const height = box.offsetHeight
  const floating = anchor.closest<HTMLElement>(".floating-toolbar")
  if (floating) {
    const bar = floating.getBoundingClientRect()
    const beside = floating.dataset["vertical"] === "true" && (bar.right + width + 12 <= innerWidth || bar.left - width - 12 >= 0)
    const left = beside ? bar.right + width + 12 <= innerWidth ? bar.right + 4 : bar.left - width - 4 : bar.left
    const top = beside ? rect.top : bar.bottom + height + 12 <= innerHeight ? bar.bottom + 4 : bar.top - height - 4
    box.style.left = `${Math.max(8, Math.min(left, innerWidth - width - 8))}px`
    box.style.top = `${Math.max(8, Math.min(top, innerHeight - height - 8))}px`
    return
  }
  box.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - width - 8))}px`
  box.style.top = `${Math.max(8, Math.min(rect.bottom + height + 8 > window.innerHeight ? rect.top - height - 4 : rect.bottom + 4, window.innerHeight - height - 8))}px`
}
