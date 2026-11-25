import { describe, expect, it } from "vitest"
import * as Y from "yjs"
import { entryMap, folderMap, macFolderId, projectFolderId, readFolderTags, requestMap, resultMap, writeFolderTags } from "../src/diagrams/diagram-model"

// The color tags of the Mac folders and the project folders of the Diagrams part (unit 4.13,
// Q-A 2:16.5 line 1).

function link(a: Y.Doc, b: Y.Doc): void {
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a))
  Y.applyUpdate(a, Y.encodeStateAsUpdate(b))
}

describe("diagram folder tags", () => {
  it("names the folders like the open state of the rows", () => {
    expect(macFolderId("MacBook")).toBe("mac:MacBook")
    expect(projectFolderId("MacBook", "/Users/a/proj")).toBe("project:MacBook|/Users/a/proj")
  })

  it("reads no tag for a folder that was never tagged", () => {
    expect(readFolderTags(new Y.Doc(), macFolderId("MacBook"))).toEqual([])
  })

  it("stores the tags in the order of the 7 colors, once each", () => {
    const doc = new Y.Doc()
    writeFolderTags(doc, "mac:A", ["blue", "red", "blue"])
    expect(readFolderTags(doc, "mac:A")).toEqual(["red", "blue"])
  })

  it("removes the key when the last tag goes", () => {
    const doc = new Y.Doc()
    writeFolderTags(doc, "mac:A", ["green"])
    writeFolderTags(doc, "mac:A", [])
    expect(folderMap(doc).has("mac:A")).toBe(false)
    expect(readFolderTags(doc, "mac:A")).toEqual([])
  })

  it("ignores a value that is not a list of known tags", () => {
    const doc = new Y.Doc()
    folderMap(doc).set("mac:A", "red")
    folderMap(doc).set("mac:B", ["red", "pink", 3])
    expect(readFolderTags(doc, "mac:A")).toEqual([])
    expect(readFolderTags(doc, "mac:B")).toEqual(["red"])
  })

  it("keeps the other maps of the room untouched", () => {
    const doc = new Y.Doc()
    writeFolderTags(doc, "mac:A", ["red"])
    expect(entryMap(doc).size).toBe(0)
    expect(requestMap(doc).size).toBe(0)
    expect(resultMap(doc).size).toBe(0)
  })

  it("shows the tags on a second device after a sync", () => {
    const one = new Y.Doc()
    const two = new Y.Doc()
    writeFolderTags(one, "project:A|/p", ["purple", "gray"])
    link(one, two)
    expect(readFolderTags(two, "project:A|/p")).toEqual(["purple", "gray"])
  })

  it("keeps the folder of each device when two devices tag at the same time", () => {
    const one = new Y.Doc()
    const two = new Y.Doc()
    writeFolderTags(one, "mac:A", ["red"])
    writeFolderTags(two, "mac:B", ["blue"])
    link(one, two)
    expect(readFolderTags(one, "mac:B")).toEqual(["blue"])
    expect(readFolderTags(two, "mac:A")).toEqual(["red"])
  })

  it("gives the same tags on both devices when both tag one folder", () => {
    const one = new Y.Doc()
    const two = new Y.Doc()
    writeFolderTags(one, "mac:A", ["red"])
    writeFolderTags(two, "mac:A", ["blue"])
    link(one, two)
    expect(readFolderTags(one, "mac:A")).toEqual(readFolderTags(two, "mac:A"))
  })
})
