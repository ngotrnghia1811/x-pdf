// A small menu that opens next to a button. One menu at a time.

export interface MenuItem {
  label: string
  run(): void
  danger?: boolean
  // A color dot before the label, for the color tags.
  color?: string
  // A check mark after the label.
  checked?: boolean
  // A name for the browser check (data-item).
  item?: string
}

let openMenu: { el: HTMLElement; close(): void } | null = null

export function closeMenu(): void {
  openMenu?.close()
}

// WHY a box as the anchor too: the tag menu opens again at the same place
// after a tap, and the list draws its rows (and the button) again by then.
export function showMenu(anchor: HTMLElement | DOMRect, items: MenuItem[]): void {
  closeMenu()
  const menu = document.createElement("div")
  menu.className = "menu"
  menu.setAttribute("role", "menu")
  for (const item of items) {
    const el = document.createElement("button")
    el.type = "button"
    el.className = item.danger ? "menu-item danger" : "menu-item"
    el.setAttribute("role", item.checked === undefined ? "menuitem" : "menuitemcheckbox")
    if (item.checked !== undefined) el.setAttribute("aria-checked", String(item.checked))
    if (item.item !== undefined) el.dataset["item"] = item.item
    if (item.color !== undefined) {
      const dot = document.createElement("span")
      dot.className = "menu-dot"
      dot.style.setProperty("--tag", item.color)
      el.append(dot)
    }
    // WHY a text node and not a span: the button itself holds the label text.
    el.append(document.createTextNode(item.label))
    if (item.checked) {
      const mark = document.createElement("span")
      mark.className = "menu-check"
      mark.textContent = "✓"
      el.append(mark)
    }
    el.addEventListener("click", (event) => {
      event.stopPropagation()
      closeMenu()
      item.run()
    })
    menu.append(el)
  }
  document.body.append(menu)
  const box = anchor instanceof HTMLElement ? anchor.getBoundingClientRect() : anchor
  const width = menu.offsetWidth
  const height = menu.offsetHeight
  menu.style.left = `${Math.max(8, Math.min(box.right - width, window.innerWidth - width - 8))}px`
  menu.style.top = `${box.bottom + height + 8 > window.innerHeight ? Math.max(8, box.top - height - 4) : box.bottom + 4}px`
  const outside = (event: Event): void => {
    if (!menu.contains(event.target as Node)) close()
  }
  const close = (): void => {
    menu.remove()
    document.removeEventListener("pointerdown", outside, true)
    if (openMenu?.el === menu) openMenu = null
  }
  // WHY a delay: the click that opened the menu must not close it.
  setTimeout(() => document.addEventListener("pointerdown", outside, true), 0)
  openMenu = { el: menu, close }
}
