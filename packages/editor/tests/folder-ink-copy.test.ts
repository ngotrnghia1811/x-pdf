import { describe, expect, it } from "vitest"
import { planFolder } from "../src/folder/folder-plan"
import type { DiskScan } from "../src/folder/folder-types"
import { FakeFolder, FakeMac } from "./fake-folder"

// The folder link and the ink copies (Q-A 12.5 line 3): a file that ends with
// " (ink).pdf" never becomes a PDF in x-pdf, and the link never moves, renames
// or trashes it. The disk agent does not report such a file, so FakeFolder does
// not report it either. The last test feeds the planner a scan that holds one.

function fileId(mac: FakeMac, name: string): string {
  const found = mac.library.allFiles().find((file) => file.name === name)
  if (!found) throw new Error(`no PDF ${name}`)
  return found.id
}

describe("ink copies and the folder link", () => {
  it("first run: imports the PDF, not its copy, and changes nothing on the disk", async () => {
    const mac = new FakeMac()
    mac.folder.write("Work/Notes.pdf", "s-notes")
    mac.folder.write("Work/Notes (ink).pdf", "s-copy")
    mac.folder.write("Only (ink).pdf", "s-only")
    const before = mac.folder.listing()
    await mac.run()
    expect(mac.entries()).toEqual(["Work/Notes:s-notes"])
    expect(mac.folder.listing()).toEqual(before)
    expect(mac.folder.trashed).toEqual([])
    expect(mac.messages).toEqual([])
  })

  it("new file: a copy that appears later is not imported", async () => {
    const mac = new FakeMac()
    mac.folder.write("Notes.pdf", "s-notes")
    await mac.run()
    mac.folder.write("Notes (ink).pdf", "s-copy")
    mac.folder.write("Other (INK).PDF", "s-other")
    await mac.run()
    await mac.run()
    expect(mac.entries()).toEqual(["Notes:s-notes"])
    expect(mac.folder.has("Notes (ink).pdf")).toBe(true)
    expect(mac.folder.has("Other (INK).PDF")).toBe(true)
    expect(mac.folder.trashed).toEqual([])
  })

  it("rename in x-pdf: the file moves and the old copy stays where it is", async () => {
    const mac = new FakeMac()
    mac.folder.write("Notes.pdf", "s-notes")
    mac.folder.write("Notes (ink).pdf", "s-copy")
    await mac.run()
    mac.library.renameFile(fileId(mac, "Notes"), "Minutes")
    await mac.run()
    expect(mac.folder.listing()).toEqual(["Minutes.pdf:s-notes", "Notes (ink).pdf"])
    expect(mac.folder.trashed).toEqual([])
  })

  it("delete in x-pdf: the PDF goes to Trash and its copy stays", async () => {
    const mac = new FakeMac()
    mac.folder.write("Work/Notes.pdf", "s-notes")
    mac.folder.write("Work/Notes (ink).pdf", "s-copy")
    await mac.run()
    mac.library.trashFile(fileId(mac, "Notes"))
    await mac.run()
    expect(mac.folder.trashed).toEqual(["Work/Notes.pdf"])
    expect(mac.folder.has("Work/Notes (ink).pdf")).toBe(true)
    expect(mac.folder.has("Work")).toBe(true)
  })

  it("delete of the group: the folder stays while it holds a copy", async () => {
    const mac = new FakeMac()
    mac.folder.write("Work/Notes.pdf", "s-notes")
    mac.folder.write("Work/Notes (ink).pdf", "s-copy")
    await mac.run()
    const group = mac.library.groupPaths().find((entry) => entry.path === "Work")
    if (!group) throw new Error("no group Work")
    mac.library.moveFile(fileId(mac, "Notes"), null)
    mac.library.deleteGroup(group.id)
    await mac.run()
    expect(mac.folder.has("Work/Notes (ink).pdf")).toBe(true)
    expect(mac.folder.trashed).toEqual([])
  })

  it("Finder: a PDF that gets a copy name leaves the folder, and the copy is not imported", async () => {
    const mac = new FakeMac()
    mac.folder.write("Notes.pdf", "s-notes")
    await mac.run()
    mac.folder.rename("Notes.pdf", "Notes (ink).pdf")
    await mac.run()
    await mac.run()
    expect(mac.entries()).toEqual([])
    expect(mac.trashedNames()).toEqual(["Notes"])
    expect(mac.folder.has("Notes (ink).pdf")).toBe(true)
  })

  it("folder path change: the new folder is a first run, copies are not imported and nothing goes to Trash", async () => {
    const mac = new FakeMac(new FakeFolder("/Volumes/Data/PDF"))
    mac.add("Notes", "s-notes", null)
    mac.add("Plan", "s-plan", null)
    mac.folder.write("Notes.pdf", "s-notes")
    mac.folder.write("Notes (ink).pdf", "s-copy")
    mac.folder.write("Extra (ink).pdf", "s-extra")
    await mac.run()
    expect(mac.entries()).toEqual(["Notes:s-notes", "Plan:s-plan"])
    expect(mac.folder.listing()).toEqual(["Extra (ink).pdf", "Notes (ink).pdf", "Notes.pdf:s-notes", "Plan.pdf:s-plan"])
    expect(mac.folder.trashed).toEqual([])
  })

  it("an entry named like a copy gets no file and no file is written over a copy", async () => {
    const mac = new FakeMac()
    mac.folder.write("Report (ink).pdf", "s-copy")
    mac.add("Report (ink)", "s-report", null)
    await mac.run()
    await mac.run()
    expect(mac.folder.listing()).toEqual(["Report (ink).pdf"])
    expect(mac.entries()).toEqual(["Report (ink):s-report"])
    expect(mac.trashedNames()).toEqual([])
  })

  it("an entry that is renamed to a copy name keeps its file where it is", async () => {
    const mac = new FakeMac()
    mac.folder.write("Notes.pdf", "s-notes")
    await mac.run()
    mac.library.renameFile(fileId(mac, "Notes"), "Notes (ink)")
    await mac.run()
    await mac.run()
    expect(mac.folder.listing()).toEqual(["Notes.pdf:s-notes"])
    expect(mac.entries()).toEqual(["Notes (ink):s-notes"])
    expect(mac.trashedNames()).toEqual([])
  })

  it("the planner itself drops a copy from a scan that holds one", () => {
    const scan: DiskScan = {
      dirs: [],
      files: [
        { path: "Notes.pdf", ino: 6, size: 7, mtimeMs: 1_000, sha256: "s-notes" },
        { path: "Notes (ink).pdf", ino: 7, size: 6, mtimeMs: 1_000, sha256: "s-copy" },
      ],
    }
    const plan = planFolder({ groups: [], files: [] }, null, scan, 1_000_000)
    const added = plan.library.flatMap((op) => (op.kind === "addFile" ? [op.path] : []))
    expect(added).toEqual(["Notes.pdf"])
    expect(plan.disk).toEqual([])
  })
})
