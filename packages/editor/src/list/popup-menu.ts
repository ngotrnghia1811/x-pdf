// A small menu that opens next to a button. One menu at a time.

export interface MenuItem {
  label: string
  // A line with a fold has no action of its own.
  run?(): void
  danger?: boolean
  // A color dot before the label, for the color tags.
  color?: string
  // A check mark after the label.
  checked?: boolean
  // A name for the browser check (data-item).
  item?: string
  // A grey line that does nothing and leaves the menu open (unit 4.13: Reverse order in Custom).
  disabled?: boolean
  // A line that opens a fold: more lines in the same menu, with a back line
  // (Q-A 13.4 line 7).
  fold?: MenuFold
}

// A choice of one value at the top of a fold, for example After or Before.
// WHY a value that the lines read when they run: the choice does not close
// the menu, so the lines of the fold ask for the value at the tap.
export interface MenuChoice {
  options: { label: string; value: string }[]
  value: string
  set(value: string): void
}

export interface MenuFold {
  items: MenuItem[]
  choice?: MenuChoice
}

let openMenu: { el: HTMLElement; close(): void } | null = null

export function closeMenu(): void {
  openMenu?.close()
}

function choiceRow(choice: MenuChoice): HTMLElement {
  const row = document.createElement("div")
  row.className = "menu-choice"
  row.setAttribute("role", "group")
  const buttons: HTMLButtonElement[] = []
  for (const option of choice.options) {
    const el = document.createElement("button")
    el.type = "button"
    el.className = "menu-choice-option"
    el.dataset["value"] = option.value
    el.textContent = option.label
    el.setAttribute("aria-pressed", String(option.value === choice.value))
    el.addEventListener("click", (event) => {
      event.stopPropagation()
      choice.value = option.value
      choice.set(option.value)
      for (const other of buttons) other.setAttribute("aria-pressed", String(other.dataset["value"] === option.value))
    })
    buttons.push(el)
    row.append(el)
  }
  return row
}

// WHY a box as the anchor too: the tag menu opens again at the same place
// after a tap, and the list draws its rows (and the button) again by then.
export function showMenu(anchor: HTMLElement | DOMRect, items: MenuItem[]): void {
  closeMenu()
  const menu = document.createElement("div")
  menu.className = "menu"
  menu.setAttribute("role", "menu")
  const box = anchor instanceof HTMLElement ? anchor.getBoundingClientRect() : anchor
  const place = (): void => {
    const width = menu.offsetWidth
    const height = menu.offsetHeight
    menu.style.left = `${Math.max(8, Math.min(box.right - width, window.innerWidth - width - 8))}px`
    menu.style.top = `${box.bottom + height + 8 > window.innerHeight ? Math.max(8, box.top - height - 4) : box.bottom + 4}px`
  }
  // Fills the menu with the lines of one level. A fold shows its own lines
  // with a back line above them.
  const fill = (lines: MenuItem[], choice: MenuChoice | undefined, back: (() => void) | null): void => {
    menu.replaceChildren()
    if (back) {
      const el = document.createElement("button")
      el.type = "button"
      el.className = "menu-item menu-back"
      el.setAttribute("role", "menuitem")
      el.dataset["item"] = "back"
      el.textContent = "‹ Back"
      el.addEventListener("click", (event) => {
        event.stopPropagation()
        back()
      })
      menu.append(el)
    }
    if (choice) menu.append(choiceRow(choice))
    for (const item of lines) menu.append(lineOf(item, lines, choice, back))
  }
  const lineOf = (item: MenuItem, level: MenuItem[], choice: MenuChoice | undefined, back: (() => void) | null): HTMLElement => {
    const el = document.createElement("button")
    el.type = "button"
    el.className = item.danger ? "menu-item danger" : "menu-item"
    el.setAttribute("role", item.checked === undefined ? "menuitem" : "menuitemcheckbox")
    if (item.checked !== undefined) el.setAttribute("aria-checked", String(item.checked))
    if (item.item !== undefined) el.dataset["item"] = item.item
    // WHY aria-disabled and not the disabled attribute: a disabled button gets no tap in some
    // browsers, and the pen tap rule must reach the same code for every line.
    if (item.disabled) el.setAttribute("aria-disabled", "true")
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
    if (item.fold) {
      const mark = document.createElement("span")
      mark.className = "menu-fold"
      mark.textContent = "›"
      el.append(mark)
    }
    el.addEventListener("click", (event) => {
      event.stopPropagation()
      if (item.disabled) return
      const fold = item.fold
      if (fold) {
        fill(fold.items, fold.choice, () => fill(level, choice, back))
        place()
        return
      }
      closeMenu()
      item.run?.()
    })
    return el
  }
  fill(items, undefined, null)
  document.body.append(menu)
  place()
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
