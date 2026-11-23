import { EXCLUDE_ATTRIBUTE, captureRatio, type Area } from "./issue-model"

// The picture of the selected part of the page (Q-A 2:10.3 line 3, Q-A 2:10.4 line 3).
// Adapted from the openlab fork, captureArea.ts.
//
// WHY html-to-image loads on the first call: the page needs it only when the
// user taps the round button. The first screen stays small (Q-A 2:10.4 line 3).

// html-to-image clones every box at scroll 0. The capture marks each scrolled box on the
// page, then moves the children of that box back by its scroll offset in the cloned SVG.
const SCROLL_ATTRIBUTE = "data-x-pdf-visual-issue-scroll"
const SVG_PREFIX = "data:image/svg+xml;charset=utf-8,"
// WHY a blank 1 x 1 PNG: without a placeholder, one image that does not load stops the
// whole capture with the error "[object Event]". An iPad showed this in the oc2 inbox.
const BLANK_PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGNgAAIAAAUAAXpeqz8AAAAASUVORK5CYII="

export interface AreaPicture {
  canvas: HTMLCanvasElement
  // The canvas pixels for one CSS pixel.
  ratio: number
}

// A computed translate is "none" or up to three values. A value can be a percentage or
// a calc(), so the shift goes into a calc().
function shifted(translate: string, x: number, y: number): string {
  const [tx = "0px", ty = "0px", tz] = translate === "none" ? [] : (translate.match(/(?:[^\s(]+|\([^)]*\))+/g) ?? [])
  return [`calc(${tx} - ${x}px)`, `calc(${ty} - ${y}px)`, tz].filter(Boolean).join(" ")
}

function unscrolled(svgUrl: string): string {
  if (!svgUrl.startsWith(SVG_PREFIX)) return svgUrl
  const doc = new DOMParser().parseFromString(decodeURIComponent(svgUrl.slice(SVG_PREFIX.length)), "image/svg+xml")
  if (doc.querySelector("parsererror")) return svgUrl
  doc.querySelectorAll(`[${SCROLL_ATTRIBUTE}]`).forEach((box) => {
    const [x = 0, y = 0] = (box.getAttribute(SCROLL_ATTRIBUTE) ?? "").split(" ").map(Number)
    box.removeAttribute(SCROLL_ATTRIBUTE)
    Array.from(box.children).forEach((child) => {
      if (!(child instanceof HTMLElement || child instanceof SVGElement)) return
      const position = child.style.getPropertyValue("position")
      // A sticky or fixed child stays where the page shows it.
      if (position === "sticky" || position === "fixed") return
      child.style.setProperty("translate", shifted(child.style.getPropertyValue("translate") || "none", x, y))
    })
  })
  return SVG_PREFIX + encodeURIComponent(new XMLSerializer().serializeToString(doc))
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => {
      image.decode().then(
        () => requestAnimationFrame(() => resolve(image)),
        () => resolve(image),
      )
    }
    image.onerror = () => reject(new Error("The picture of the page did not load."))
    image.src = src
  })
}

function pageBackground(): string {
  for (const element of [document.body, document.documentElement]) {
    const color = getComputedStyle(element).backgroundColor
    if (color && color !== "transparent" && color !== "rgba(0, 0, 0, 0)") return color
  }
  return getComputedStyle(document.documentElement).getPropertyValue("--surface").trim() || "#ffffff"
}

// A picture of `area` (CSS pixels of the window) without the parts that carry EXCLUDE_ATTRIBUTE.
export async function captureArea(area: Area): Promise<AreaPicture> {
  const width = window.innerWidth
  const height = window.innerHeight
  const ratio = captureRatio(width, height, window.devicePixelRatio || 1)
  const scrolled = Array.from(document.body.querySelectorAll("*")).filter((element) => element.scrollTop !== 0 || element.scrollLeft !== 0)
  scrolled.forEach((element) => element.setAttribute(SCROLL_ATTRIBUTE, `${element.scrollLeft} ${element.scrollTop}`))
  try {
    const { toSvg } = await import("html-to-image")
    const svg = await toSvg(document.body, {
      width,
      height,
      filter: (node) => !(node instanceof Element && node.hasAttribute(EXCLUDE_ATTRIBUTE)),
      imagePlaceholder: BLANK_PNG,
      onImageErrorHandler: () => undefined,
    })
    const image = await loadImage(unscrolled(svg))
    const page = document.createElement("canvas")
    page.width = Math.round(width * ratio)
    page.height = Math.round(height * ratio)
    const pageContext = page.getContext("2d")
    if (!pageContext) throw new Error("The browser gave no canvas for the picture.")
    pageContext.fillStyle = pageBackground()
    pageContext.fillRect(0, 0, page.width, page.height)
    pageContext.drawImage(image, 0, 0, page.width, page.height)
    const canvas = document.createElement("canvas")
    canvas.width = Math.max(1, Math.round(area.width * ratio))
    canvas.height = Math.max(1, Math.round(area.height * ratio))
    const context = canvas.getContext("2d")
    if (!context) throw new Error("The browser gave no canvas for the picture.")
    context.drawImage(page, Math.round(area.x * ratio), Math.round(area.y * ratio), canvas.width, canvas.height, 0, 0, canvas.width, canvas.height)
    return { canvas, ratio }
  } finally {
    scrolled.forEach((element) => element.removeAttribute(SCROLL_ATTRIBUTE))
  }
}
