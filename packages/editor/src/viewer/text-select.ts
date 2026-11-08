import type { ToolPrefs } from "../app/prefs"
import type { InkDoc } from "../ink/ink-doc"
import { hitItem, itemBox } from "../ink/item-geometry"
import { rotatePoint } from "../pages/rotation"
import { nearestWord, pageWords, selectedWords, wordAt, type Word } from "../search/select-words"
import { measureText } from "../search/text-measure"
import { host } from "../host/host-api"
import type { PageColumn, PagePoint } from "./page-column"
import { menuPosition } from "./lasso-overlay"
import type { PdfPool } from "./pdf-pool"

interface Options {
  ink: InkDoc
  column: PageColumn
  pool: PdfPool
  stage: HTMLElement
  prefs(): ToolPrefs
  colors(): readonly string[]
  changed(): void
  message(text: string): void
}

interface Drag {
  point: PagePoint
  last: PagePoint
  words: Promise<Word[]>
}

export class TextSelect {
  readonly menu = document.createElement("div")
  private drag: Drag | null = null
  private selected: { key: string; id: string } | null = null
  private preview: HTMLElement | null = null
  private readonly cache = new Map<string, Promise<Word[]>>()
  private dead = false

  constructor(private readonly options: Options) {
    this.menu.className = "text-select-menu"
    this.menu.dataset["noDraw"] = "1"
    this.menu.hidden = true
    options.stage.append(this.menu)
  }

  private read(point: PagePoint): Promise<Word[]> {
    const entry = this.options.column.surfaceAt(point.index)?.entry
    if (!entry || entry.source.kind === "template") return Promise.resolve([])
    let result = this.cache.get(point.key)
    if (!result) {
      result = (async () => {
        const found = await this.options.pool.findOrOpen(entry.source)
        if (!found) return []
        const items = await found.pdf.textItems(found.index)
        const matrix = found.pdf.viewTransform(found.index, 0)
        return matrix ? pageWords(items, matrix, measureText) : []
      })().catch(() => { this.cache.delete(point.key); return [] })
      // Only retain text geometry for recent pages of this open PDF.
      if (this.cache.size >= 12) this.cache.delete(this.cache.keys().next().value as string)
      this.cache.set(point.key, result)
    }
    return result
  }

  start(event: PointerEvent): boolean {
    const point = this.options.column.pagePoint(event.clientX, event.clientY)
    if (!point?.inside) return false
    this.clear()
    this.drag = { point, last: point, words: this.read(point) }
    this.paintPreview(this.drag)
    return true
  }

  move(event: PointerEvent): void {
    const drag = this.drag
    if (!drag) return
    const point = this.options.column.pagePoint(event.clientX, event.clientY, drag.point.index)
    if (point) drag.last = point
    this.paintPreview(drag)
  }

  private pick(drag: Drag, words: Word[]) {
    const from = wordAt(words, drag.point.x, drag.point.y, 3 / this.options.column.layout.scale)
    return selectedWords(words, from, nearestWord(words, drag.last.x, drag.last.y))
  }

  private paintPreview(drag: Drag): void {
    void drag.words.then((words) => {
      if (this.drag !== drag || this.dead) return
      this.preview?.remove()
      const picked = this.pick(drag, words)
      if (!picked) return
      const surface = this.options.column.surfaceAt(drag.point.index)
      if (!surface) return
      const layer = document.createElement("div")
      layer.className = "text-selection"
      const { entry } = surface
      const shown = entry.rotation % 180 === 0 ? { width: entry.width, height: entry.height } : { width: entry.height, height: entry.width }
      for (let i = 0; i < picked.boxes.length; i += 4) {
        const [x, y, w, h] = picked.boxes.slice(i, i + 4) as [number, number, number, number]
        const a = rotatePoint(entry.rotation, entry, { x, y })
        const b = rotatePoint(entry.rotation, entry, { x: x + w, y: y + h })
        const mark = document.createElement("span")
        Object.assign(mark.style, { left: `${100 * Math.min(a.x, b.x) / shown.width}%`, top: `${100 * Math.min(a.y, b.y) / shown.height}%`, width: `${100 * Math.abs(b.x - a.x) / shown.width}%`, height: `${100 * Math.abs(b.y - a.y) / shown.height}%` })
        layer.append(mark)
      }
      surface.el.append(layer)
      this.preview = layer
    })
  }

  end(event: PointerEvent | null): void {
    if (event) this.move(event)
    const drag = this.drag
    if (!drag) return
    // Keep the token until the asynchronous text read completes. A new gesture
    // or a tool change cancels this one, so late reads never create highlights.
    void drag.words.then((words) => {
      if (this.drag !== drag || this.dead) return
      this.drag = null
      this.preview?.remove()
      this.preview = null
      const existing = this.options.ink.items.list(drag.point.key).find((item) => item.kind === "hl" && hitItem(item, drag.point.x, drag.point.y, 0))
      if (Math.hypot(drag.point.x - drag.last.x, drag.point.y - drag.last.y) < 3 && existing) {
        this.select(drag.point.key, existing.id)
        return
      }
      const picked = this.pick(drag, words)
      if (!picked) {
        if (words.length === 0) this.options.message("This page has no selectable text.")
        return
      }
      const { ink } = this.options
      ink.endStep()
      const id = ink.items.addHighlight(drag.point.key, { ...picked, color: this.options.prefs().selectText.color })
      ink.endStep()
      this.options.changed()
      this.select(drag.point.key, id)
    })
  }

  private select(key: string, id: string): void {
    this.selected = { key, id }
    this.menu.replaceChildren()
    const button = (action: string, label: string, run: () => void): void => {
      const b = document.createElement("button")
      b.type = "button"
      b.dataset["action"] = `text-${action}`
      b.textContent = label
      b.addEventListener("click", run)
      this.menu.append(b)
    }
    button("copy", "Copy text", () => {
      const item = this.options.ink.items.get(key, id)
      if (!item) return
      const bridge = host()
      const copy = bridge ? bridge.copyText(item.text) : navigator.clipboard.writeText(item.text)
      void copy.then(() => this.options.message("Text copied"), () => this.options.message("Text could not be copied."))
    })
    button("color", "Color", () => {
      const previous = this.menu.querySelector(".text-select-colors")
      if (previous) { previous.remove(); return }
      const row = document.createElement("div")
      row.className = "text-select-colors"
      for (const color of this.options.colors()) {
        const b = document.createElement("button")
        b.type = "button"
        b.setAttribute("aria-label", color)
        b.style.backgroundColor = color
        b.addEventListener("click", () => {
          const { ink } = this.options
          ink.endStep(); ink.items.update(key, new Map([[id, { color }]])); ink.endStep()
          this.options.changed()
        })
        row.append(b)
      }
      this.menu.append(row)
      this.reposition()
    })
    button("delete", "Delete", () => {
      const { ink } = this.options
      ink.endStep(); ink.items.remove(key, id); ink.endStep()
      this.options.changed()
      this.clear()
    })
    this.menu.hidden = false
    this.reposition()
  }

  reposition(): void {
    const selected = this.selected
    if (!selected) return
    const item = this.options.ink.items.get(selected.key, selected.id)
    const index = this.options.column.indexOfKey(selected.key)
    const entry = this.options.column.surfaceAt(index)?.entry
    const rect = this.options.column.layout.pages[index]
    if (!item || !entry || !rect) { this.clear(); return }
    const box = itemBox(item)
    const a = rotatePoint(entry.rotation, entry, { x: box.minX, y: box.minY })
    const b = rotatePoint(entry.rotation, entry, { x: box.maxX, y: box.maxY })
    const scale = this.options.column.layout.scale
    const scroll = this.options.column.scroller
    const position = menuPosition({ left: rect.x + Math.min(a.x, b.x) * scale - scroll.scrollLeft, top: rect.y + Math.min(a.y, b.y) * scale - scroll.scrollTop, width: Math.abs(a.x - b.x) * scale, height: Math.abs(a.y - b.y) * scale }, { width: this.menu.offsetWidth, height: this.menu.offsetHeight }, { width: this.options.stage.clientWidth, height: this.options.stage.clientHeight })
    Object.assign(this.menu.style, { left: `${position.left}px`, top: `${position.top}px` })
  }

  clear(): void {
    this.drag = null
    this.selected = null
    this.preview?.remove()
    this.preview = null
    this.menu.hidden = true
  }

  destroy(): void { this.dead = true; this.clear(); this.cache.clear(); this.menu.remove() }
}
