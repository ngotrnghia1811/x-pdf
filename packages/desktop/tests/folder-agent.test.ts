import { createHash } from "node:crypto"
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { FolderAgent } from "../src/main/folder-agent"

// The ink copy rules of the disk agent (Q-A 12.5 line 3): the scan skips
// "name (ink).pdf" and writeInkCopy writes next to the original.

const PDF = new TextEncoder().encode("%PDF-1.7\nfake ink copy\n")
const agents: FolderAgent[] = []

function sha256(file: string): string {
  return createHash("sha256").update(readFileSync(file)).digest("hex")
}

async function makeAgent(): Promise<{ agent: FolderAgent; root: string }> {
  const base = mkdtempSync(path.join(os.tmpdir(), "x-pdf-agent-"))
  const root = path.join(base, "pdf")
  mkdirSync(root)
  const agent = new FolderAgent({ manifestFile: path.join(base, "manifest.json"), isDefault: () => false, trash: async () => undefined, onChange: () => undefined })
  agents.push(agent)
  await agent.setRoot(root)
  return { agent, root }
}

afterEach(() => {
  for (const agent of agents.splice(0)) agent.stop()
})

describe("scan and ink copies", () => {
  it("does not report an ink copy and marks its folder as a folder with other content", async () => {
    const { agent, root } = await makeAgent()
    mkdirSync(path.join(root, "Work"))
    mkdirSync(path.join(root, "Empty"))
    writeFileSync(path.join(root, "Work", "Notes.pdf"), PDF)
    writeFileSync(path.join(root, "Work", "Notes (ink).pdf"), PDF)
    writeFileSync(path.join(root, "Top (INK).PDF"), PDF)
    const answer = await agent.scan()
    if (!answer.ok) throw new Error(answer.error)
    expect(answer.scan.files.map((file) => file.path)).toEqual(["Work/Notes.pdf"])
    const dirs = Object.fromEntries(answer.scan.dirs.map((dir) => [dir.path, dir.other]))
    expect(dirs).toEqual({ Work: true, Empty: false })
  })
})

describe("write an ink copy", () => {
  it("writes next to the original, replaces an older copy and leaves the original alone", async () => {
    const { agent, root } = await makeAgent()
    mkdirSync(path.join(root, "Math"))
    const original = path.join(root, "Math", "Notes.pdf")
    writeFileSync(original, PDF)
    const before = sha256(original)
    expect(await agent.writeInkCopy("Math/Notes.pdf", PDF)).toBe("Math/Notes (ink).pdf")
    const second = new TextEncoder().encode("%PDF-1.7\nsecond copy\n")
    expect(await agent.writeInkCopy("Math/Notes.pdf", second)).toBe("Math/Notes (ink).pdf")
    expect(readFileSync(path.join(root, "Math", "Notes (ink).pdf"))).toEqual(Buffer.from(second))
    expect(sha256(original)).toBe(before)
    expect(readdirSync(path.join(root, "Math")).sort()).toEqual(["Notes (ink).pdf", "Notes.pdf"])
  })

  it("writes into the root when the folder of the PDF is not there, and makes no folder", async () => {
    const { agent, root } = await makeAgent()
    expect(await agent.writeInkCopy("Gone/Notes.pdf", PDF)).toBe("Notes (ink).pdf")
    expect(readdirSync(root)).toEqual(["Notes (ink).pdf"])
  })

  it("refuses a path that leaves the folder, a copy name, a file that is not a PDF and bytes that are not a PDF", async () => {
    const { agent, root } = await makeAgent()
    await expect(agent.writeInkCopy("../Notes.pdf", PDF)).rejects.toThrow()
    await expect(agent.writeInkCopy("Notes (ink).pdf", PDF)).rejects.toThrow()
    await expect(agent.writeInkCopy("Notes.txt", PDF)).rejects.toThrow()
    await expect(agent.writeInkCopy("Notes.pdf", new TextEncoder().encode("hello world"))).rejects.toThrow("not a PDF")
    expect(readdirSync(root)).toEqual([])
  })

  it("leaves no temp file when the rename fails", async () => {
    const { agent, root } = await makeAgent()
    mkdirSync(path.join(root, "Notes (ink).pdf"))
    await expect(agent.writeInkCopy("Notes.pdf", PDF)).rejects.toThrow()
    expect(readdirSync(root)).toEqual(["Notes (ink).pdf"])
  })

  it("writes nothing when the folder is missing", async () => {
    const { agent, root } = await makeAgent()
    const gone = path.join(root, "..", "gone")
    await agent.setRoot(gone)
    await expect(agent.writeInkCopy("Notes.pdf", PDF)).rejects.toThrow("missing")
  })
})
