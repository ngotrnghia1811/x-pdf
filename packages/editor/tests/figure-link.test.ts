import { createHash } from "node:crypto"
import { describe, expect, it } from "vitest"
import * as Y from "yjs"
import { FigureLink, canLinkFigures } from "../src/figures/figure-link"
import type { FigureFile, FigureScanAnswer } from "../src/figures/figure-types"
import type { XPdfHost } from "../src/host/host-api"
import { Library } from "../src/library/library-model"

const ROOT = "/Users/test/Documents/blog-figures"

function sha(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex")
}

// The disk of the fake Mac: a map from figure path to bytes.
class FakeDisk {
  readonly files = new Map<string, Uint8Array>()
  scans = 0
  failure: string | null = null
  skipped: { path: string; reason: string }[] = []
  listeners: (() => void)[] = []

  put(path: string, text: string): void {
    this.files.set(path, new TextEncoder().encode(text))
  }

  host(): XPdfHost {
    const disk = this
    return {
      scanFigures: async (): Promise<FigureScanAnswer> => {
        disk.scans++
        if (disk.failure) return { ok: false, error: disk.failure }
        const files: FigureFile[] = [...disk.files].map(([path, bytes]) => ({ path, size: bytes.length, sha256: sha(bytes), width: 4, height: 3 }))
        return { ok: true, root: ROOT, files, skipped: disk.skipped }
      },
      readFigureFile: async (path: string) => disk.files.get(path) ?? new Uint8Array(),
      onFigureChange: (listener: () => void) => {
        disk.listeners.push(listener)
        return () => undefined
      },
    } as unknown as XPdfHost
  }
}

function setup(enabled = true) {
  const library = new Library(new Y.Doc())
  const disk = new FakeDisk()
  const messages: string[] = []
  const finished: string[] = []
  let time = 1000
  const link = new FigureLink({
    host: disk.host(),
    library,
    enabled: () => enabled,
    // The fake "PDF" is the PNG bytes with a prefix. WHY: the link test does not need a real PDF.
    makePdf: async (png) => new Uint8Array([...new TextEncoder().encode("pdf:"), ...png]),
    storeBytes: async (bytes) => ({ sha256: sha(bytes), size: bytes.length, pageCount: 1, finish: () => finished.push(sha(bytes)) }),
    message: (text) => messages.push(text),
    now: () => time++,
  })
  return { library, disk, messages, finished, link }
}

describe("FigureLink", () => {
  it("adds a figure for each PNG and keeps the ids on a second run", async () => {
    const { library, disk, link, finished } = setup()
    disk.put("blog-figures/hero.png", "one")
    disk.put("blog-figures/deep/b.png", "two")
    await link.run()
    expect(library.figures().map((file) => file.figure)).toEqual(["blog-figures/deep/b.png", "blog-figures/hero.png"])
    expect(finished).toHaveLength(2)
    const ids = library.figures().map((file) => file.id)
    await link.run()
    expect(library.figures().map((file) => file.id)).toEqual(ids)
    expect(finished).toHaveLength(2)
    expect(library.pdfFiles()).toEqual([])
  })

  it("replaces the picture of a changed PNG and keeps the entry", async () => {
    const { library, disk, link } = setup()
    disk.put("blog-figures/hero.png", "one")
    await link.run()
    const before = library.figures()[0]!
    disk.put("blog-figures/hero.png", "changed")
    await link.run()
    const after = library.figures()[0]!
    expect(after.id).toBe(before.id)
    expect(after.sha256).not.toBe(before.sha256)
    expect(after.figureSha).toBe(sha(new TextEncoder().encode("changed")))
  })

  it("moves a vanished PNG to the Trash and brings it back", async () => {
    const { library, disk, link } = setup()
    disk.put("blog-figures/hero.png", "one")
    await link.run()
    const id = library.figures()[0]!.id
    disk.files.delete("blog-figures/hero.png")
    await link.run()
    expect(library.figures()).toEqual([])
    expect(library.trash().map((file) => file.id)).toEqual([id])
    expect(library.file(id)?.figureGone).not.toBeNull()
    await link.run()
    expect(library.trash()).toHaveLength(1)
    disk.put("blog-figures/hero.png", "one")
    await link.run()
    expect(library.figures().map((file) => file.id)).toEqual([id])
    expect(library.file(id)?.figureGone).toBeNull()
  })

  it("does not trash a restored gone figure again", async () => {
    const { library, disk, link } = setup()
    disk.put("blog-figures/hero.png", "one")
    await link.run()
    const id = library.figures()[0]!.id
    disk.files.clear()
    await link.run()
    library.restoreFile(id)
    await link.run()
    expect(library.figures().map((file) => file.id)).toEqual([id])
  })

  it("changes nothing when the scan fails", async () => {
    const { library, disk, link } = setup()
    disk.put("blog-figures/hero.png", "one")
    await link.run()
    disk.failure = "The figure folder is not there."
    await link.run()
    expect(library.figures()).toHaveLength(1)
    expect(link.state.error).toBe("The figure folder is not there.")
  })

  it("does not scan while the setting is empty", async () => {
    const { library, disk, link } = setup(false)
    disk.put("blog-figures/hero.png", "one")
    await link.run()
    expect(disk.scans).toBe(0)
    expect(library.allFiles()).toEqual([])
  })

  it("tells about a skipped PNG once", async () => {
    const { disk, link, messages } = setup()
    disk.skipped = [{ path: "blog-figures/empty.png", reason: "is empty" }]
    await link.run()
    await link.run()
    expect(messages).toEqual(['x-pdf skipped the figure "blog-figures/empty.png". The file is empty.'])
  })

  it("skips a PNG that x-pdf cannot show and does not try it again", async () => {
    const { library, disk, messages } = setup()
    let tries = 0
    const link = new FigureLink({
      host: disk.host(),
      library,
      enabled: () => true,
      makePdf: async () => {
        tries++
        throw new Error("bad data")
      },
      storeBytes: async () => {
        throw new Error("not used")
      },
      message: (text) => messages.push(text),
    })
    disk.put("blog-figures/bad.png", "x")
    await link.run()
    await link.run()
    expect(tries).toBe(1)
    expect(library.figures()).toEqual([])
    expect(messages).toEqual(['x-pdf cannot show the figure "blog-figures/bad.png": bad data'])
  })

  it("leaves a PNG alone that changed between the scan and the read", async () => {
    const { library, disk, link } = setup()
    disk.put("blog-figures/hero.png", "one")
    const host = disk.host()
    const scan = host.scanFigures!.bind(host)
    host.scanFigures = async () => {
      const answer = await scan()
      disk.put("blog-figures/hero.png", "two")
      return answer
    }
    const racing = new FigureLink({ host, library, enabled: () => true, makePdf: async (png) => png, storeBytes: async (bytes) => ({ sha256: sha(bytes), size: bytes.length, pageCount: 1, finish: () => undefined }), message: () => undefined })
    await racing.run()
    expect(library.figures()).toEqual([])
  })

  it("names the figures whose copy may need a write", async () => {
    const library = new Library(new Y.Doc())
    const disk = new FakeDisk()
    const changed: string[][] = []
    const link = new FigureLink({
      host: disk.host(),
      library,
      enabled: () => true,
      makePdf: async (png) => png,
      storeBytes: async (bytes) => ({ sha256: sha(bytes), size: bytes.length, pageCount: 1, finish: () => undefined }),
      message: () => undefined,
      changed: (ids) => changed.push(ids),
    })
    disk.put("blog-figures/a.png", "one")
    disk.put("blog-figures/b.png", "two")
    await link.run()
    expect(changed).toHaveLength(1)
    expect(changed[0]).toHaveLength(2)
    // Nothing changed, so the second run names nothing.
    await link.run()
    expect(changed).toHaveLength(1)
    // A changed original names its figure.
    disk.put("blog-figures/a.png", "three")
    await link.run()
    expect(changed).toHaveLength(2)
    expect(changed[1]).toEqual([library.figures().find((file) => file.figure === "blog-figures/a.png")!.id])
  })

  it("asks for a run when the agent reports a change", async () => {
    const { disk, link } = setup()
    link.start()
    expect(disk.listeners).toHaveLength(1)
    expect(canLinkFigures(disk.host())).toBe(true)
    expect(canLinkFigures({} as XPdfHost)).toBe(false)
    expect(canLinkFigures(null)).toBe(false)
  })
})
