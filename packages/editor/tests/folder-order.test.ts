import { describe, expect, it } from "vitest"
import { FakeFolder, FakeMac, syncDocs } from "./fake-folder"

// The manual order of the file list (unit 4.13, Q-A 2:15.2, Q-A 2:16.5) has no name on the disk.
// Finder has no order, so the folder link must write nothing for an order change.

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

// A Mac that ran once. `ops` holds every disk change that the link asks for after that.
async function linkedMac(): Promise<{ mac: FakeMac; ops: string[] }> {
  const folder = new FakeFolder()
  const ops: string[] = []
  const mac = new FakeMac(folder)
  folder.write("Alpha/One.pdf", "s-one")
  folder.write("Alpha/Two.pdf", "s-two")
  folder.write("Alpha/Three.pdf", "s-three")
  folder.write("Bravo/Four.pdf", "s-four")
  folder.mkdir("Charlie")
  folder.write("Top A.pdf", "s-topa")
  folder.write("Top B.pdf", "s-topb")
  folder.write("Top C.pdf", "s-topc")
  await mac.run()
  const apply = folder.apply.bind(folder)
  folder.apply = (op) => {
    ops.push(op.kind)
    return apply(op)
  }
  return { mac, ops }
}

describe("folder link: the manual order writes nothing on the disk", () => {
  it("changes no file, no folder and no manifest for an order change in one level", async () => {
    const { mac, ops } = await linkedMac()
    const listing = mac.folder.listing()
    const manifest = JSON.stringify(mac.folder.manifest)
    // Folders at the top level.
    must(mac.library.placeItem("group", groupId(mac, "Charlie"), null, groupId(mac, "Alpha")))
    // PDFs at the top level.
    must(mac.library.placeItem("file", fileId(mac, "Top C"), null, fileId(mac, "Top A")))
    // PDFs inside a folder.
    must(mac.library.placeItem("file", fileId(mac, "Three"), groupId(mac, "Alpha"), fileId(mac, "One")))
    expect(mac.library.tree().groups.map((group) => group.name)).toEqual(["Charlie", "Alpha", "Bravo"])
    expect(mac.library.tree().files.map((file) => file.name)).toEqual(["Top C", "Top A", "Top B"])
    await mac.run()
    expect(ops).toEqual([])
    expect(mac.folder.listing()).toEqual(listing)
    expect(JSON.stringify(mac.folder.manifest)).toBe(manifest)
    expect(mac.folder.trashed).toEqual([])
    expect(mac.messages).toEqual([])
  })

  it("keeps the order and writes nothing on a second run", async () => {
    const { mac, ops } = await linkedMac()
    must(mac.library.placeItem("group", groupId(mac, "Bravo"), null, groupId(mac, "Alpha")))
    await mac.run()
    await mac.run()
    expect(ops).toEqual([])
    expect(mac.library.tree().groups.map((group) => group.name)).toEqual(["Bravo", "Alpha", "Charlie"])
  })

  it("moves the file when a place is in another folder, like a move", async () => {
    const { mac, ops } = await linkedMac()
    must(mac.library.placeItem("file", fileId(mac, "Four"), groupId(mac, "Alpha"), fileId(mac, "Two")))
    await mac.run()
    expect(ops).toEqual(["moveFile"])
    expect(mac.folder.has("Alpha/Four.pdf")).toBe(true)
    expect(mac.folder.has("Bravo/Four.pdf")).toBe(false)
    // The level had the name order One, Three, Two. Four goes before Two.
    const alpha = mac.library.tree().groups.find((group) => group.name === "Alpha")
    expect(alpha?.files.map((file) => file.name)).toEqual(["One", "Three", "Four", "Two"])
  })

  it("shows the order of one Mac on the other Mac and writes nothing on its disk", async () => {
    const one = await linkedMac()
    const two = new FakeMac()
    syncDocs(one.mac.doc, two.doc)
    await two.run()
    const twoOps: string[] = []
    const apply = two.folder.apply.bind(two.folder)
    two.folder.apply = (op) => {
      twoOps.push(op.kind)
      return apply(op)
    }
    const listing = two.folder.listing()
    must(one.mac.library.placeItem("group", groupId(one.mac, "Charlie"), null, groupId(one.mac, "Alpha")))
    syncDocs(one.mac.doc, two.doc)
    await two.run()
    expect(two.library.tree().groups.map((group) => group.name)).toEqual(["Charlie", "Alpha", "Bravo"])
    expect(twoOps).toEqual([])
    expect(two.folder.listing()).toEqual(listing)
  })
})
