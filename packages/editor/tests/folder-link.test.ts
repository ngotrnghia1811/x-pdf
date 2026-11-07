import { describe, expect, it } from "vitest"
import { parseManifest } from "../src/folder/folder-manifest"
import { planClashes, planFolder, SETTLE_MS } from "../src/folder/folder-plan"
import { FakeFolder, FakeMac, syncDocs } from "./fake-folder"

// The folder link of the Mac app (P17, Q-A 3.2, Q-A 5.3): the plan, the
// manifest and the link, on a folder in memory.

function must<T>(result: { ok: true; value: T } | { ok: false; reason: string }): T {
  if (!result.ok) throw new Error(result.reason)
  return result.value
}

function groupId(mac: FakeMac, path: string): string {
  const found = mac.library.groupPaths().find((group) => group.path === path)
  if (!found) throw new Error(`no group ${path}`)
  return found.id
}

function fileId(mac: FakeMac, name: string): string {
  const found = mac.library.allFiles().find((file) => file.name === name)
  if (!found) throw new Error(`no PDF ${name}`)
  return found.id
}

// A Mac that ran once, with Work/2026 and three PDFs.
async function linkedMac(): Promise<FakeMac> {
  const mac = new FakeMac()
  mac.folder.write("Work/2026/Plan.pdf", "s-plan")
  mac.folder.write("Work/Notes.pdf", "s-notes")
  mac.folder.write("Work/todo.txt", "text")
  mac.folder.write("Work/.hidden.pdf", "s-hidden")
  mac.folder.write("Top.pdf", "s-top")
  await mac.run()
  return mac
}

describe("folder link: first run", () => {
  it("adds the PDFs of the folder, makes the groups, and changes nothing on the disk", async () => {
    const mac = new FakeMac()
    mac.folder.write("Work/2026/Plan.pdf", "s-plan")
    mac.folder.write("Work/Notes.pdf", "s-notes")
    mac.folder.write("Work/todo.txt", "text")
    mac.folder.write("Work/.hidden.pdf", "s-hidden")
    mac.folder.write("Top.pdf", "s-top")
    const before = mac.folder.listing()
    await mac.run()
    expect(mac.entries()).toEqual(["Top:s-top", "Work/2026/Plan:s-plan", "Work/Notes:s-notes"])
    expect(mac.folder.listing()).toEqual(before)
    expect(mac.folder.trashed).toEqual([])
    expect(Object.keys(mac.folder.manifest?.files ?? {})).toHaveLength(3)
    expect(Object.keys(mac.folder.manifest?.dirs ?? {})).toHaveLength(2)
  })

  it("writes the PDFs of the library and links a file with the same name and bytes", async () => {
    const mac = new FakeMac()
    const work = must(mac.library.createGroup("Work", null))
    mac.add("Notes", "s-notes", work)
    mac.add("Plan", "s-plan", null)
    mac.folder.write("Plan.pdf", "s-plan")
    const planIno = mac.folder.node("Plan.pdf")?.ino
    await mac.run()
    expect(mac.entries()).toEqual(["Plan:s-plan", "Work/Notes:s-notes"])
    expect(mac.folder.listing()).toEqual(["Plan.pdf:s-plan", "Work/", "Work/Notes.pdf:s-notes"])
    expect(mac.folder.node("Plan.pdf")?.ino).toBe(planIno)
  })

  it("never trashes on a first run, also with a broken manifest", async () => {
    const mac = new FakeMac()
    mac.add("Gone", "s-gone", null)
    mac.folder.manifest = parseManifest("{not json", mac.folder.root)
    expect(mac.folder.manifest).toBeNull()
    await mac.run()
    expect(mac.trashedNames()).toEqual([])
    expect(mac.folder.listing()).toEqual(["Gone.pdf:s-gone"])
  })

  it("reads a valid manifest and refuses a manifest of another folder", () => {
    const text = JSON.stringify({ version: 1, root: "/a", files: { e1: { path: "A.pdf", ino: 3, sha256: "x", size: 1, mtimeMs: 2 } }, dirs: {}, left: {} })
    expect(parseManifest(text, "/a")?.files["e1"]?.path).toBe("A.pdf")
    expect(parseManifest(text, "/b")).toBeNull()
    expect(parseManifest(null, "/a")).toBeNull()
    expect(parseManifest(JSON.stringify({ version: 1, root: "/a", files: { e1: { path: 3 } }, dirs: {}, left: {} }), "/a")).toBeNull()
  })

  it("waits for a new file that an app still writes", () => {
    const folder = new FakeFolder()
    folder.write("New.pdf", "s-new", 5_000)
    const plan = planFolder({ groups: [], files: [] }, null, folder.scan(), 5_000 + SETTLE_MS - 1)
    expect(plan.library).toEqual([])
    expect(plan.unsettled).toBe(true)
  })
})

describe("folder link: changes in x-pdf", () => {
  it("writes a new PDF into the folder of its group", async () => {
    const mac = await linkedMac()
    mac.add("Fresh", "s-fresh", groupId(mac, "Work/2026"))
    await mac.run()
    expect(mac.folder.node("Work/2026/Fresh.pdf")?.sha256).toBe("s-fresh")
  })

  it("renames and moves the file of a renamed or moved PDF, with the same inode", async () => {
    const mac = await linkedMac()
    const ino = mac.folder.node("Work/Notes.pdf")?.ino
    must(mac.library.renameFile(fileId(mac, "Notes"), "Minutes"))
    must(mac.library.moveFile(fileId(mac, "Minutes"), groupId(mac, "Work/2026")))
    await mac.run()
    expect(mac.folder.has("Work/Notes.pdf")).toBe(false)
    expect(mac.folder.node("Work/2026/Minutes.pdf")?.ino).toBe(ino)
  })

  it("makes, renames, moves and deletes the folders of groups", async () => {
    const mac = await linkedMac()
    const home = must(mac.library.createGroup("Home", null))
    must(mac.library.createGroup("Bills", home))
    await mac.run()
    expect(mac.folder.has("Home/Bills")).toBe(true)
    must(mac.library.renameGroup(home, "House"))
    must(mac.library.moveGroup(groupId(mac, "Work/2026"), home))
    await mac.run()
    expect(mac.folder.listing()).toContain("House/2026/Plan.pdf:s-plan")
    expect(mac.folder.has("House/Bills")).toBe(true)
    expect(mac.folder.has("Work/2026")).toBe(false)
    // Delete: the PDFs and subgroups move up, the empty folder goes.
    must(mac.library.deleteGroup(home))
    await mac.run()
    expect(mac.folder.listing()).toContain("2026/Plan.pdf:s-plan")
    expect(mac.folder.has("Bills")).toBe(true)
    expect(mac.folder.has("House")).toBe(false)
    expect(mac.entries()).toContain("2026/Plan:s-plan")
  })

  it("keeps the folder of a deleted group that holds other files, and does not make a group of it again", async () => {
    const mac = await linkedMac()
    must(mac.library.deleteGroup(groupId(mac, "Work")))
    await mac.run()
    await mac.run()
    expect(mac.folder.listing()).toEqual(["2026/", "2026/Plan.pdf:s-plan", "Notes.pdf:s-notes", "Top.pdf:s-top", "Work/", "Work/.hidden.pdf:s-hidden", "Work/todo.txt"])
    expect(mac.library.groupPaths().map((group) => group.path)).toEqual(["2026"])
  })

  it("moves the file of a PDF in the x-pdf Trash to the macOS Trash, and Restore writes it again", async () => {
    const mac = await linkedMac()
    must(mac.library.trashFile(fileId(mac, "Top")))
    await mac.run()
    expect(mac.folder.trashed).toEqual(["Top.pdf"])
    expect(mac.folder.has("Top.pdf")).toBe(false)
    must(mac.library.restoreFile(fileId(mac, "Top")))
    await mac.run()
    expect(mac.folder.node("Top.pdf")?.sha256).toBe("s-top")
    // Empty Trash changes nothing on the disk.
    must(mac.library.trashFile(fileId(mac, "Top")))
    await mac.run()
    const listing = mac.folder.listing()
    mac.library.emptyTrash()
    await mac.run()
    expect(mac.folder.listing()).toEqual(listing)
  })
})

describe("folder link: changes in Finder", () => {
  it("renames and moves the entry of a renamed or moved file, and keeps the entry id (the ink)", async () => {
    const mac = await linkedMac()
    const id = fileId(mac, "Notes")
    mac.folder.rename("Work/Notes.pdf", "Work/2026/Minutes.pdf")
    await mac.run()
    expect(mac.entries()).toContain("Work/2026/Minutes:s-notes")
    expect(fileId(mac, "Minutes")).toBe(id)
    expect(mac.trashedNames()).toEqual([])
  })

  it("moves the entry of a deleted file to the x-pdf Trash, also when the app was closed", async () => {
    const mac = await linkedMac()
    mac.folder.remove("Work/Notes.pdf")
    // A new link object: the app starts again with the same manifest.
    const again = new FakeMac(mac.folder)
    syncDocs(mac.doc, again.doc)
    for (const sha of mac.bytes) again.bytes.add(sha)
    await again.run()
    expect(again.trashedNames()).toEqual(["Notes"])
    expect(mac.folder.trashed).toEqual([])
  })

  it("adds a new file, and makes groups for new folders", async () => {
    const mac = await linkedMac()
    mac.folder.write("Home/Bills/Water.pdf", "s-water")
    await mac.run()
    expect(mac.entries()).toContain("Home/Bills/Water:s-water")
  })

  it("renames and moves the group of a renamed or moved folder", async () => {
    const mac = await linkedMac()
    const id = groupId(mac, "Work/2026")
    mac.folder.mkdir("Archive")
    mac.folder.rename("Work/2026", "Archive/Y2026")
    await mac.run()
    expect(mac.library.groupPath(id)).toBe("Archive/Y2026")
    expect(mac.entries()).toContain("Archive/Y2026/Plan:s-plan")
    expect(mac.trashedNames()).toEqual([])
  })

  it("deletes the group of a deleted folder and trashes its PDFs", async () => {
    const mac = await linkedMac()
    mac.folder.remove("Work/2026")
    await mac.run()
    expect(mac.library.groupPaths().map((group) => group.path)).toEqual(["Work"])
    expect(mac.trashedNames()).toEqual(["Plan"])
  })

  it("gives the entry the new bytes of a changed file and keeps its id", async () => {
    const mac = await linkedMac()
    const id = fileId(mac, "Top")
    mac.folder.write("Top.pdf", "s-top-v2")
    await mac.run()
    expect(mac.library.file(id)?.sha256).toBe("s-top-v2")
  })

  it("leaves a file that is not a valid PDF out, with one message", async () => {
    const mac = await linkedMac()
    mac.folder.write("Broken.pdf", "bad-bytes")
    await mac.run()
    await mac.run()
    expect(mac.entries()).not.toContain("Broken:bad-bytes")
    expect(mac.messages.filter((text) => text.includes("Broken.pdf"))).toHaveLength(1)
    expect(mac.folder.has("Broken.pdf")).toBe(true)
  })

  it("stops when the folder is missing and trashes nothing", async () => {
    const mac = await linkedMac()
    mac.folder.rootMissing = true
    await mac.run()
    expect(mac.link.state.error).toContain("is not there")
    expect(mac.trashedNames()).toEqual([])
    expect(mac.entries()).toHaveLength(3)
  })
})

describe("folder link: two Macs", () => {
  async function settle(a: FakeMac, b: FakeMac): Promise<void> {
    for (let i = 0; i < 4; i++) {
      await a.run()
      syncDocs(a.doc, b.doc)
      for (const sha of a.bytes) b.bytes.add(sha)
      await b.run()
      syncDocs(a.doc, b.doc)
      for (const sha of b.bytes) a.bytes.add(sha)
    }
  }

  it("gives two PDFs with the same name one name each, with a stable result", async () => {
    const a = new FakeMac(new FakeFolder("/a"))
    const b = new FakeMac(new FakeFolder("/b"))
    await settle(a, b)
    // Both Macs add "Notes" while they are offline.
    a.add("Notes", "s-a", null, 10)
    b.add("Notes", "s-b", null, 20)
    await a.run()
    await b.run()
    await settle(a, b)
    expect(a.entries()).toEqual(["Notes 2:s-b", "Notes:s-a"])
    expect(b.entries()).toEqual(a.entries())
    expect(a.folder.listing()).toEqual(["Notes 2.pdf:s-b", "Notes.pdf:s-a"])
    expect(b.folder.listing()).toEqual(a.folder.listing())
    expect(planClashes({ groups: [], files: a.library.allFiles().map((file) => ({ ...file, trashed: false, hasBytes: true })) })).toEqual([])
    const before = a.folder.listing()
    await settle(a, b)
    expect(a.folder.listing()).toEqual(before)
    expect(a.folder.trashed).toEqual([])
    expect(b.folder.trashed).toEqual([])
  })

  it("takes a rename in the folder of one Mac to the folder of the other", async () => {
    const a = new FakeMac(new FakeFolder("/a"))
    const b = new FakeMac(new FakeFolder("/b"))
    a.folder.write("Work/Notes.pdf", "s-notes")
    await settle(a, b)
    expect(b.folder.listing()).toEqual(["Work/", "Work/Notes.pdf:s-notes"])
    b.folder.rename("Work/Notes.pdf", "Work/Minutes.pdf")
    await settle(a, b)
    expect(a.folder.listing()).toEqual(["Work/", "Work/Minutes.pdf:s-notes"])
    expect(a.trashedNames()).toEqual([])
  })

  it("writes the new bytes of a file changed on one Mac into the folder of the other", async () => {
    const a = new FakeMac(new FakeFolder("/a"))
    const b = new FakeMac(new FakeFolder("/b"))
    a.folder.write("Top.pdf", "s-v1")
    await settle(a, b)
    a.folder.write("Top.pdf", "s-v2")
    await settle(a, b)
    expect(b.folder.listing()).toEqual(["Top.pdf:s-v2"])
    expect(b.entries()).toEqual(["Top:s-v2"])
  })

  it("makes two folders with the same name one group each", async () => {
    const a = new FakeMac(new FakeFolder("/a"))
    const b = new FakeMac(new FakeFolder("/b"))
    await settle(a, b)
    a.folder.write("Work/A.pdf", "s-1")
    b.folder.write("Work/B.pdf", "s-2")
    await a.run()
    await b.run()
    await settle(a, b)
    expect(a.library.groupPaths().map((group) => group.path)).toEqual(["Work", "Work 2"])
    expect(a.folder.listing()).toEqual(b.folder.listing())
    expect(a.trashedNames()).toEqual([])
  })
})
