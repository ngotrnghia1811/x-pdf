import * as Y from "yjs"
import { isInkCopyFile } from "../src/export/ink-copy-name"
import { FolderLink } from "../src/folder/folder-link"
import { applyToManifest, emptyManifest, type DiskResult } from "../src/folder/folder-manifest"
import { baseOf, parentOf, pathKey } from "../src/folder/folder-plan"
import type { DiskOp, DiskScan, FolderManifest, ScanAnswer } from "../src/folder/folder-types"
import type { DiskOpWithBytes, XPdfHost } from "../src/host/host-api"
import { Library } from "../src/library/library-model"

// A PDF folder in memory, with the rules of the disk agent of the Mac app
// (packages/desktop/src/main/folder-agent.ts). The content of a file is its
// SHA-256 as text, so a test can name the bytes.

interface Node {
  path: string
  ino: number
  kind: "dir" | "pdf" | "other"
  sha256: string
  mtimeMs: number
}

const OLD = 1_000

export class FakeFolder {
  private readonly nodes = new Map<string, Node>()
  private nextIno = 100
  rootMissing = false
  trashed: string[] = []
  manifest: FolderManifest | null = null
  now = 1_000_000

  constructor(readonly root = "/Users/test/Documents/x-pdf") {}

  // ---- Changes in "Finder" ------------------------------------------------

  mkdir(path: string): void {
    this.nodes.set(pathKey(path), { path, ino: this.nextIno++, kind: "dir", sha256: "", mtimeMs: OLD })
  }

  // Makes a file and its folders. A name that does not end in .pdf is an other
  // file. So is an ink copy, because the disk agent does not report it.
  write(path: string, sha256: string, mtimeMs = OLD): void {
    const dir = parentOf(path)
    if (dir !== "" && !this.nodes.has(pathKey(dir))) this.mkdirs(dir)
    const old = this.nodes.get(pathKey(path))
    this.nodes.set(pathKey(path), { path, ino: old?.ino ?? this.nextIno++, kind: /\.pdf$/i.test(path) && !isInkCopyFile(baseOf(path)) ? "pdf" : "other", sha256, mtimeMs })
  }

  mkdirs(path: string): void {
    const parts = path.split("/")
    for (let i = 1; i <= parts.length; i++) {
      const sub = parts.slice(0, i).join("/")
      if (!this.nodes.has(pathKey(sub))) this.mkdir(sub)
    }
  }

  // A rename or a move. A folder moves with its content. Keeps the inodes.
  rename(from: string, to: string): void {
    const fromKey = pathKey(from)
    for (const [key, node] of [...this.nodes]) {
      if (key !== fromKey && !key.startsWith(`${fromKey}/`)) continue
      this.nodes.delete(key)
      const path = to + node.path.slice(from.length)
      this.nodes.set(pathKey(path), { ...node, path })
    }
  }

  remove(path: string): void {
    const key = pathKey(path)
    for (const nodeKey of [...this.nodes.keys()]) if (nodeKey === key || nodeKey.startsWith(`${key}/`)) this.nodes.delete(nodeKey)
  }

  // ---- Reading ------------------------------------------------------------

  has(path: string): boolean {
    return this.nodes.has(pathKey(path))
  }

  node(path: string): Node | undefined {
    return this.nodes.get(pathKey(path))
  }

  // The sorted paths, with "/" after a folder and ":<sha>" after a PDF.
  listing(): string[] {
    return [...this.nodes.values()].map((node) => (node.kind === "dir" ? `${node.path}/` : node.kind === "pdf" ? `${node.path}:${node.sha256}` : node.path)).sort()
  }

  scan(): DiskScan {
    const scan: DiskScan = { dirs: [], files: [] }
    for (const node of this.nodes.values()) {
      if (baseOf(node.path).startsWith(".")) continue
      if (node.kind === "dir") scan.dirs.push({ path: node.path, ino: node.ino, other: [...this.nodes.values()].some((child) => parentOf(child.path) === node.path && (child.kind === "other" || (baseOf(child.path).startsWith(".") && baseOf(child.path) !== ".DS_Store"))) })
      else if (node.kind === "pdf") scan.files.push({ path: node.path, ino: node.ino, size: node.sha256.length, mtimeMs: node.mtimeMs, sha256: node.sha256 })
    }
    return scan
  }

  // ---- The disk agent -------------------------------------------------------

  private parentExists(path: string): boolean {
    const dir = parentOf(path)
    return dir === "" || this.nodes.get(pathKey(dir))?.kind === "dir"
  }

  apply(op: DiskOpWithBytes): string | null {
    const result: DiskResult = {}
    const free = (path: string): boolean => !this.nodes.has(pathKey(path)) && this.parentExists(path)
    const at = (path: string, ino: number): Node | null => {
      const node = this.nodes.get(pathKey(path))
      return node && node.ino === ino ? node : null
    }
    switch (op.kind) {
      case "mkdir":
        if (!free(op.path)) return `mkdir ${op.path}: the place is taken`
        this.mkdir(op.path)
        result.ino = this.nodes.get(pathKey(op.path))?.ino as number
        break
      case "moveDir":
        if (!at(op.from, op.ino) || !free(op.to)) return `moveDir ${op.from}: not possible`
        this.rename(op.from, op.to)
        break
      case "removeDir": {
        const key = pathKey(op.path)
        if ([...this.nodes.keys()].some((nodeKey) => nodeKey.startsWith(`${key}/`))) return `removeDir ${op.path}: not empty`
        this.nodes.delete(key)
        break
      }
      case "leaveDir":
        break
      case "writeFile": {
        if (!free(op.path) || !op.bytes) return `writeFile ${op.path}: not possible`
        const sha = new TextDecoder().decode(op.bytes)
        this.write(op.path, sha, this.now)
        const node = this.nodes.get(pathKey(op.path)) as Node
        result.record = { path: node.path, ino: node.ino, sha256: sha, size: sha.length, mtimeMs: node.mtimeMs }
        break
      }
      case "replaceFile": {
        const node = at(op.path, op.ino)
        if (!node || node.sha256 !== op.oldSha256 || !op.bytes) return `replaceFile ${op.path}: not possible`
        const sha = new TextDecoder().decode(op.bytes)
        this.nodes.set(pathKey(op.path), { ...node, ino: this.nextIno++, sha256: sha, mtimeMs: this.now })
        const fresh = this.nodes.get(pathKey(op.path)) as Node
        result.record = { path: fresh.path, ino: fresh.ino, sha256: sha, size: sha.length, mtimeMs: fresh.mtimeMs }
        break
      }
      case "moveFile": {
        const node = at(op.from, op.ino)
        if (!node || !free(op.to)) return `moveFile ${op.from}: not possible`
        this.rename(op.from, op.to)
        result.record = { path: op.to, ino: node.ino, sha256: node.sha256, size: node.sha256.length, mtimeMs: node.mtimeMs }
        break
      }
      case "trashFile":
        if (!at(op.path, op.ino)) return `trashFile ${op.path}: not possible`
        this.trashed.push(op.path)
        this.remove(op.path)
        break
      default:
        break
    }
    this.manifest ??= emptyManifest(this.root)
    applyToManifest(this.manifest, op as DiskOp, result)
    return null
  }

  host(): XPdfHost {
    const notUsed = (): never => {
      throw new Error("not used in the tests")
    }
    return {
      config: notUsed,
      state: notUsed,
      setSettings: notUsed,
      chooseFolder: notUsed,
      showInFinder: notUsed,
      setWindowColor: notUsed,
      copyImage: notUsed,
      copyText: notUsed,
      onCommand: notUsed,
      onState: notUsed,
      onFolderChange: () => undefined,
      scanFolder: async (): Promise<ScanAnswer> => {
        if (this.rootMissing) return { ok: false, error: `The PDF folder ${this.root} is not there.` }
        const manifest = this.manifest ? (JSON.parse(JSON.stringify(this.manifest)) as FolderManifest) : null
        return { ok: true, root: this.root, scan: this.scan(), manifest }
      },
      applyFolder: async (ops) => {
        const errors: string[] = []
        for (const op of ops) {
          const error = this.apply(op)
          if (error) errors.push(error)
        }
        return { errors }
      },
      writeInkCopy: notUsed,
      readFolderFile: async (path) => {
        const node = this.nodes.get(pathKey(path))
        if (!node || node.kind !== "pdf") throw new Error(`no file ${path}`)
        return new TextEncoder().encode(node.sha256)
      },
    }
  }
}

// One Mac: a library, its bytes, a folder and the link.
export class FakeMac {
  readonly doc = new Y.Doc()
  readonly library = new Library(this.doc)
  readonly bytes = new Set<string>()
  readonly messages: string[] = []
  readonly link: FolderLink

  constructor(readonly folder = new FakeFolder()) {
    this.link = new FolderLink({
      host: folder.host(),
      library: this.library,
      hasBytes: (sha) => this.bytes.has(sha),
      readBytes: async (sha) => (this.bytes.has(sha) ? new TextEncoder().encode(sha) : null),
      storeBytes: async (data) => {
        const sha = new TextDecoder().decode(data)
        if (sha.startsWith("bad")) throw new Error("Invalid PDF structure.")
        this.bytes.add(sha)
        return { sha256: sha, size: sha.length, pageCount: 1, finish: () => undefined }
      },
      message: (text) => this.messages.push(text),
    })
  }

  // Adds a PDF in x-pdf, as Add PDF does.
  add(name: string, sha: string, groupId: string | null = null, now?: number): string {
    this.bytes.add(sha)
    return this.library.addFile({ name, sha256: sha, size: sha.length, pageCount: 1, groupId }, now)
  }

  async run(): Promise<void> {
    await this.link.run()
  }

  // name -> group path of each live entry, sorted.
  entries(): string[] {
    return this.library
      .allFiles()
      .filter((file) => file.trashedAt === null)
      .map((file) => `${file.groupId === null ? "" : `${this.library.groupPath(file.groupId)}/`}${file.name}:${file.sha256}`)
      .sort()
  }

  trashedNames(): string[] {
    return this.library
      .trash()
      .map((file) => file.name)
      .sort()
  }
}

// Sends the changes of each document to the other, like the hub.
export function syncDocs(a: Y.Doc, b: Y.Doc): void {
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a, Y.encodeStateVector(b)))
  Y.applyUpdate(a, Y.encodeStateAsUpdate(b, Y.encodeStateVector(a)))
}
