import { clientLog } from "../app/client-log-setup"
import { repairCanvases, watchCopies } from "./capture-canvases"
import { drawSettled, hashBytes } from "./capture-settle"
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

// The size of the small copy that tells when the picture stopped changing (capture-settle.ts).
const SIGNATURE_WIDTH = 160
const SIGNATURE_HEIGHT = 120

// A picture of `area` (CSS pixels of the window) without the parts that carry EXCLUDE_ATTRIBUTE.
//
// Unit 4.12 part D (Q-A 2:12.6), the ink was missing in the picture:
// - The picture is drawn again and again until it stops changing. WHY: WebKit loads the canvases
//   inside the SVG after the first draw. See capture-settle.ts.
// - A canvas whose copy came out empty is painted straight from the live canvas. WHY: the iPad can
//   refuse the pixels of a big canvas. See capture-canvases.ts.
// - One client log line tells what happened, because a script cannot run Safari on the iPad.
//   The line comes on a failure too. Nothing in it can stop the picture or the report.
export async function captureArea(area: Area): Promise<AreaPicture> {
  const started = performance.now()
  const width = window.innerWidth
  const height = window.innerHeight
  const ratio = captureRatio(width, height, window.devicePixelRatio || 1)
  const scrolled = Array.from(document.body.querySelectorAll("*")).filter((element) => element.scrollTop !== 0 || element.scrollLeft !== 0)
  scrolled.forEach((element) => element.setAttribute(SCROLL_ATTRIBUTE, `${element.scrollLeft} ${element.scrollTop}`))
  const watch = watchCopies<HTMLCanvasElement>(HTMLCanvasElement.prototype)
  const facts = { svg: 0, bytes: -1, draws: 0, settled: false, repaired: 0, failure: "" }
  try {
    const { toSvg } = await import("html-to-image")
    const svg = await toSvg(document.body, {
      width,
      height,
      filter: (node) => !(node instanceof Element && node.hasAttribute(EXCLUDE_ATTRIBUTE)),
      imagePlaceholder: BLANK_PNG,
      onImageErrorHandler: () => undefined,
    })
    watch.stop()
    facts.svg = svg.length
    const image = await loadImage(unscrolled(svg))
    const page = document.createElement("canvas")
    page.width = Math.round(width * ratio)
    page.height = Math.round(height * ratio)
    const pageContext = page.getContext("2d")
    if (!pageContext) throw new Error("The browser gave no canvas for the picture.")
    const small = document.createElement("canvas")
    small.width = SIGNATURE_WIDTH
    small.height = SIGNATURE_HEIGHT
    const smallContext = small.getContext("2d", { willReadFrequently: true })
    if (!smallContext) throw new Error("The browser gave no canvas for the picture.")
    const background = pageBackground()
    const settle = await drawSettled({
      draw: () => {
        pageContext.fillStyle = background
        pageContext.fillRect(0, 0, page.width, page.height)
        pageContext.drawImage(image, 0, 0, page.width, page.height)
        smallContext.drawImage(page, 0, 0, SIGNATURE_WIDTH, SIGNATURE_HEIGHT)
        return hashBytes(smallContext.getImageData(0, 0, SIGNATURE_WIDTH, SIGNATURE_HEIGHT).data)
      },
      wait: (ms) => new Promise((resolve) => window.setTimeout(resolve, ms)),
      now: () => performance.now(),
    })
    facts.draws = settle.draws
    facts.settled = settle.settled
    facts.repaired = repairCanvases(watch.stats.failed, pageContext, ratio, { left: area.x, top: area.y, right: area.x + area.width, bottom: area.y + area.height }, EXCLUDE_ATTRIBUTE)
    const canvas = document.createElement("canvas")
    canvas.width = Math.max(1, Math.round(area.width * ratio))
    canvas.height = Math.max(1, Math.round(area.height * ratio))
    const context = canvas.getContext("2d")
    if (!context) throw new Error("The browser gave no canvas for the picture.")
    context.drawImage(page, Math.round(area.x * ratio), Math.round(area.y * ratio), canvas.width, canvas.height, 0, 0, canvas.width, canvas.height)
    // The size of the PNG tells a plain white picture (a few kB) from one with the page and the ink.
    facts.bytes = await new Promise<number>((resolve) => {
      try {
        canvas.toBlob((blob) => resolve(blob?.size ?? -1), "image/png")
      } catch {
        resolve(-1)
      }
    })
    return { canvas, ratio }
  } catch (error) {
    facts.failure = error instanceof Error ? error.message : String(error)
    throw error
  } finally {
    watch.stop()
    scrolled.forEach((element) => element.removeAttribute(SCROLL_ATTRIBUTE))
    const ms = Math.round(performance.now() - started)
    clientLog.add("issue-capture", `area=${Math.round(area.width)}x${Math.round(area.height)} canvases=${watch.stats.copied} empty=${watch.stats.empty} repaired=${facts.repaired} svg=${facts.svg} bytes=${facts.bytes} draws=${facts.draws} settled=${facts.settled ? "yes" : "no"} ms=${ms}${facts.failure ? ` failed=${facts.failure.slice(0, 120)}` : ""}`)
  }
}
