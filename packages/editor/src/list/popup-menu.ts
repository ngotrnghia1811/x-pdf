// A small menu that opens next to a button. One menu at a time.

export interface MenuItem {
  label: string
  run(): void
  danger?: boolean
}

let openMenu: { el: HTMLElement; close(): void } | null = null

export function closeMenu(): void {
  openMenu?.close()
}

export function showMenu(anchor: HTMLElement, items: MenuItem[]): void {
  closeMenu()
  const menu = document.createElement("div")
  menu.className = "menu"
  menu.setAttribute("role", "menu")
  for (const item of items) {
    const el = document.createElement("button")
    el.type = "button"
    el.className = item.danger ? "menu-item danger" : "menu-item"
    el.setAttribute("role", "menuitem")
    el.textContent = item.label
    el.addEventListener("click", (event) => {
      event.stopPropagation()
      closeMenu()
      item.run()
    })
    menu.append(el)
  }
  document.body.append(menu)
  const box = anchor.getBoundingClientRect()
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
