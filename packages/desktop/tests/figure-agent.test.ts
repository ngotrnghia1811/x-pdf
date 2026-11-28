import { createHash } from "node:crypto"
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"
import { FigureAgent } from "../src/main/figure-agent"

// The figure folder rules of the disk agent (unit 4.14): the scan only reads,
// it skips copies, hidden files and other types, and writeCopy writes one
// "(ink).png" through a hidden temp file and one rename.

function png(width: number, height: number, tail = "body"): Uint8Array {
  const head = new Uint8Array(24)
  head.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52])
  const view = new DataView(head.buffer)
  view.setUint32(16, width)
  view.setUint32(20, height)
  return Buffer.concat([head, Buffer.from(tail)])
}

const agents: FigureAgent[] = []

function sha256(file: string): string {
  return createHash("sha256").update(readFileSync(file)).digest("hex")
}

async function makeAgent(): Promise<{ agent: FigureAgent; root: string; base: string; changes: () => number }> {
  const base = mkdtempSync(path.join(os.tmpdir(), "x-pdf-figures-"))
  const root = path.join(base, "blog-figures")
  mkdirSync(root)
  let changes = 0
  const agent = new FigureAgent({ onChange: () => (changes += 1) })
  agents.push(agent)
  await agent.setRoot(root)
  return { agent, root, base, changes: () => changes }
}

afterEach(() => {
  for (const agent of agents.splice(0)) agent.stop()
})

describe("scan", () => {
  it("lists the PNG files with their size and leaves everything else alone", async () => {
    const { agent, root } = await makeAgent()
    mkdirSync(path.join(root, "src"))
    mkdirSync(path.join(root, "deep", "er"), { recursive: true })
    writeFileSync(path.join(root, "hero.png"), png(2560, 1440))
    writeFileSync(path.join(root, "HERO2.PNG"), png(10, 20))
    writeFileSync(path.join(root, "deep", "er", "cell.png"), png(30, 40))
    writeFileSync(path.join(root, "hero (ink).png"), png(2560, 1440, "copy"))
    writeFileSync(path.join(root, ".hidden.png"), png(1, 1))
    writeFileSync(path.join(root, "deck.pptx"), "pptx")
    writeFileSync(path.join(root, "src", "make.py"), "print(1)")
    const answer = await agent.scan()
    if (!answer.ok) throw new Error(answer.error)
    expect(answer.files.map((file) => [file.path, file.width, file.height])).toEqual([
      ["blog-figures/deep/er/cell.png", 30, 40],
      ["blog-figures/hero.png", 2560, 1440],
      ["blog-figures/HERO2.PNG", 10, 20],
    ])
    expect(answer.skipped).toEqual([])
    expect(answer.files[1]!.sha256).toBe(sha256(path.join(root, "hero.png")))
  })

  it("never follows a link out of the folder", async () => {
    const { agent, root, base } = await makeAgent()
    mkdirSync(path.join(base, "outside"))
    writeFileSync(path.join(base, "outside", "secret.png"), png(5, 5))
    symlinkSync(path.join(base, "outside"), path.join(root, "linked"))
    symlinkSync(path.join(base, "outside", "secret.png"), path.join(root, "alias.png"))
    const answer = await agent.scan()
    if (!answer.ok) throw new Error(answer.error)
    expect(answer.files).toEqual([])
  })

  it("skips a bad PNG with a plain reason and keeps the good ones", async () => {
    const { agent, root } = await makeAgent()
    writeFileSync(path.join(root, "empty.png"), "")
    writeFileSync(path.join(root, "text.png"), "this is not a picture at all")
    writeFileSync(path.join(root, "huge.png"), png(10_000, 10_000))
    writeFileSync(path.join(root, "good.png"), png(4, 4))
    const answer = await agent.scan()
    if (!answer.ok) throw new Error(answer.error)
    expect(answer.files.map((file) => file.path)).toEqual(["blog-figures/good.png"])
    expect(Object.fromEntries(answer.skipped.map((skip) => [skip.path, skip.reason]))).toEqual({
      "blog-figures/empty.png": "is empty",
      "blog-figures/text.png": "is not a PNG picture",
      "blog-figures/huge.png": "has 10000 x 10000 pixels, more than the limit of 25 million",
    })
  })

  it("answers with no scan when no folder is set", async () => {
    const { agent } = await makeAgent()
    await agent.setRoot("")
    expect(await agent.scan()).toEqual({ ok: false, error: "No figure folder is set." })
    await expect(agent.writeCopy("blog-figures/a.png", png(1, 1))).rejects.toThrow()
  })

  it("tells the page about a change of the folder", async () => {
    const { agent, root, changes } = await makeAgent()
    const before = changes()
    // WHY write again at each try: macOS starts the watch stream a little after setRoot returns, and a
    // write before that is not reported. The agent scans at the start, so this gap costs nothing there.
    let count = 0
    await vi.waitFor(
      () => {
        writeFileSync(path.join(root, `new-${count++}.png`), png(2, 2))
        expect(changes()).toBeGreaterThan(before)
      },
      { timeout: 10_000, interval: 700 },
    )
    expect(agent.folder).toBe(root)
  })
})

describe("paths", () => {
  it("refuses a path that leaves the folder or names another folder", async () => {
    const { agent } = await makeAgent()
    expect(() => agent.absolute("blog-figures/../x.png")).toThrow()
    expect(() => agent.absolute("other/x.png")).toThrow()
    expect(() => agent.absolute("/etc/passwd")).toThrow()
    await expect(agent.readFile("blog-figures/notes.txt")).rejects.toThrow()
    await expect(agent.readFile("blog-figures/a (ink).png")).rejects.toThrow()
  })
})

describe("write a copy", () => {
  it("writes next to the figure, replaces an older copy and never touches the figure", async () => {
    const { agent, root } = await makeAgent()
    mkdirSync(path.join(root, "deep"))
    writeFileSync(path.join(root, "deep", "a.png"), png(8, 8, "original"))
    const before = sha256(path.join(root, "deep", "a.png"))
    expect(await agent.writeCopy("blog-figures/deep/a.png", png(8, 8, "first"))).toBe("blog-figures/deep/a (ink).png")
    expect(readFileSync(path.join(root, "deep", "a (ink).png")).toString("latin1")).toContain("first")
    await agent.writeCopy("blog-figures/deep/a.png", png(8, 8, "second"))
    expect(readFileSync(path.join(root, "deep", "a (ink).png")).toString("latin1")).toContain("second")
    expect(sha256(path.join(root, "deep", "a.png"))).toBe(before)
    expect(readdirSync(path.join(root, "deep")).sort()).toEqual(["a (ink).png", "a.png"])
  })

  it("does not list the copy as a figure", async () => {
    const { agent, root } = await makeAgent()
    writeFileSync(path.join(root, "a.png"), png(8, 8))
    await agent.writeCopy("blog-figures/a.png", png(8, 8, "copy"))
    const answer = await agent.scan()
    if (!answer.ok) throw new Error(answer.error)
    expect(answer.files.map((file) => file.path)).toEqual(["blog-figures/a.png"])
  })

  it("refuses bytes that are no PNG and leaves the old copy whole", async () => {
    const { agent, root } = await makeAgent()
    writeFileSync(path.join(root, "a.png"), png(8, 8))
    await agent.writeCopy("blog-figures/a.png", png(8, 8, "good copy"))
    await expect(agent.writeCopy("blog-figures/a.png", new TextEncoder().encode("%PDF-1.7 nope"))).rejects.toThrow("not a PNG")
    expect(readFileSync(path.join(root, "a (ink).png")).toString("latin1")).toContain("good copy")
    expect(readdirSync(root).sort()).toEqual(["a (ink).png", "a.png"])
  })

  it("writes no copy for a figure that is gone, a copy path or a bad path", async () => {
    const { agent, root } = await makeAgent()
    await expect(agent.writeCopy("blog-figures/gone.png", png(8, 8))).rejects.toThrow()
    writeFileSync(path.join(root, "a.png"), png(8, 8))
    await expect(agent.writeCopy("blog-figures/a (ink).png", png(8, 8))).rejects.toThrow("not the path of a figure")
    await expect(agent.writeCopy("blog-figures/../a.png", png(8, 8))).rejects.toThrow()
    expect(readdirSync(root)).toEqual(["a.png"])
  })

  it("refuses a folder link that points out of the figure folder", async () => {
    const { agent, root, base } = await makeAgent()
    mkdirSync(path.join(base, "outside"))
    writeFileSync(path.join(base, "outside", "a.png"), png(8, 8))
    symlinkSync(path.join(base, "outside"), path.join(root, "linked"))
    await expect(agent.writeCopy("blog-figures/linked/a.png", png(8, 8))).rejects.toThrow()
    expect(readdirSync(path.join(base, "outside"))).toEqual(["a.png"])
  })
})
