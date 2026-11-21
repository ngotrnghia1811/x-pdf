// The floating toolbar shows a copy of the sync status and the cog button of
// the top bar. The PDF view and the diagram view both use this helper, so the
// copy has one rule in one place. The click on the copy goes to the original.
export interface BarCopy {
  status: HTMLElement
  settings: HTMLButtonElement
  stop(): void
}

export function copyBarParts(statusElement: HTMLElement, settingsButton: HTMLButtonElement): BarCopy {
  const settings = settingsButton.cloneNode(true) as HTMLButtonElement
  settings.addEventListener("click", () => settingsButton.click())
  const status = statusElement.cloneNode(true) as HTMLElement
  const copy = (): void => {
    status.replaceChildren(...Array.from(statusElement.childNodes, (node) => node.cloneNode(true)))
    for (const attr of statusElement.attributes) if (attr.name !== "hidden") status.setAttribute(attr.name, attr.value)
  }
  const observer = new MutationObserver(copy)
  observer.observe(statusElement, { attributes: true, childList: true, subtree: true, characterData: true })
  return { status, settings, stop: () => observer.disconnect() }
}
