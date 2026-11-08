import type { InkDoc } from "../ink/ink-doc"
import { fitPicture } from "../ink/picture-item"
import type { PageColumn } from "./page-column"
import { isPictureFile, PICTURE_ACCEPT, PICTURE_UNREADABLE, preparePicture } from "./picture-decode"

interface InsertOptions {
  column: PageColumn
  ink: InkDoc
  device: string
  locked(): boolean
  save(bytes: Uint8Array): Promise<string>
  changed(): void
  message(text: string): void
}

export class PictureInsert {
  readonly input = document.createElement("input")
  private dead = false
  private readonly stop: (() => void)[] = []

  constructor(private readonly options: InsertOptions) {
    this.input.type = "file"
    this.input.accept = PICTURE_ACCEPT
    this.input.hidden = true
    this.input.dataset["action"] = "picture-file"
    this.input.addEventListener("change", () => {
      const file = this.input.files?.[0]
      this.input.value = ""
      if (file) void this.insert(file)
    })
    const drop = (event: DragEvent): void => {
      const files = [...(event.dataTransfer?.files ?? [])].filter(isPictureFile)
      if (!files.length) return
      event.preventDefault()
      event.stopPropagation()
      const point = options.column.pagePoint(event.clientX, event.clientY)
      if (!point?.inside || options.locked()) return
      for (const file of files) void this.insert(file, point)
    }
    const paste = (event: ClipboardEvent): void => {
      // WHY: a paste into a text editor belongs to that editor, not the page.
      const target = event.target
      if (target instanceof Element && target.closest("input, textarea, [contenteditable]")) return
      const file = [...(event.clipboardData?.items ?? [])].find((item) => item.kind === "file" && item.type.startsWith("image/"))?.getAsFile()
      if (!file) return
      event.preventDefault()
      if (!options.locked()) void this.insert(file)
    }
    options.column.scroller.addEventListener("drop", drop)
    window.addEventListener("paste", paste)
    this.stop.push(() => options.column.scroller.removeEventListener("drop", drop), () => window.removeEventListener("paste", paste))
  }

  pick(): void {
    if (!this.options.locked()) this.input.click()
  }

  private async insert(file: File, point?: { index: number; x: number; y: number }): Promise<void> {
    const o = this.options
    if (this.dead || o.locked()) return
    const entry = o.column.surfaceAt(point?.index ?? o.column.currentIndex())?.entry
    if (!entry) return
    let prepared: Awaited<ReturnType<typeof preparePicture>>
    try { prepared = await preparePicture(file) } catch { o.message(PICTURE_UNREADABLE); return }
    if (this.dead || o.locked() || !o.column.entries().some((p) => p.id === entry.id)) return
    try {
      const sha256 = await o.save(prepared.bytes)
      if (this.dead || o.locked() || !o.column.entries().some((p) => p.id === entry.id)) return
      const frame = fitPicture(prepared, entry, point)
      o.ink.endStep()
      o.ink.items.addPicture(entry.inkKey, { sha256, ...frame, crop: [0, 0, 1, 1], naturalWidth: prepared.width, naturalHeight: prepared.height, device: o.device })
      o.ink.endStep()
      o.changed()
    } catch { o.message("This picture could not be saved. The device storage can be full.") }
  }

  destroy(): void {
    this.dead = true
    for (const stop of this.stop) stop()
  }
}
