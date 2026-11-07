// The data of the folder link between the library and the PDF folder of a
// Mac. The page (folder-link.ts) and the main process of the Mac app
// (packages/desktop/src/main/folder-agent.ts) share these types.
//
// A path is relative to the root folder, with "/" between the names, for
// example "Work/2026/Notes.pdf". The root itself is "".

// One folder on the disk. Hidden folders are not in the scan.
export interface DiskDir {
  path: string
  ino: number
  // True when the folder holds a file that x-pdf must keep: a file that is
  // not a PDF, a hidden file other than .DS_Store, or a link.
  other: boolean
}

// One PDF file on the disk. Hidden files are not in the scan.
export interface DiskFile {
  path: string
  ino: number
  size: number
  mtimeMs: number
  sha256: string
}

export interface DiskScan {
  dirs: DiskDir[]
  files: DiskFile[]
}

// What the link saw last time, per file entry and per group.
export interface FileRecord {
  path: string
  ino: number
  sha256: string
  size: number
  mtimeMs: number
}

export interface DirRecord {
  path: string
  ino: number
}

export interface FolderManifest {
  version: 1
  // The absolute path of the root folder. A manifest of another root counts
  // as no manifest (a first run).
  root: string
  files: Record<string, FileRecord>
  dirs: Record<string, DirRecord>
  // Folders of deleted groups that still hold other files. The link keeps
  // them and does not make a group of them again, unless a PDF comes in.
  left: Record<string, DirRecord>
}

// The library as the planner sees it.
export interface LinkGroup {
  id: string
  name: string
  parentId: string | null
}

export interface LinkFile {
  id: string
  name: string
  groupId: string | null
  sha256: string
  addedAt: number
  trashed: boolean
  // True when the bytes are on this device, so that the link can write them.
  hasBytes: boolean
}

export interface LinkLibrary {
  groups: LinkGroup[]
  files: LinkFile[]
}

// Changes of the library. The page makes them.
export type LibraryOp =
  | { kind: "renameFile"; id: string; name: string }
  | { kind: "placeFile"; id: string; groupId: string | null; name: string }
  | { kind: "trashFile"; id: string }
  | { kind: "addFile"; path: string; name: string; groupId: string | null; disk: FileRecord }
  | { kind: "replaceBytes"; id: string; disk: FileRecord }
  | { kind: "renameGroup"; id: string; name: string }
  | { kind: "placeGroup"; id: string; parentId: string | null; name: string }
  | { kind: "createGroup"; path: string; name: string; parentId: string | null; ino: number }
  | { kind: "deleteGroup"; id: string }

// Changes of the disk and of the manifest. The main process makes them.
// Each disk change updates the manifest after it succeeds.
export type DiskOp =
  | { kind: "mkdir"; path: string; groupId: string }
  | { kind: "moveDir"; from: string; to: string; groupId: string; ino: number }
  | { kind: "removeDir"; path: string; groupId: string; ino: number }
  | { kind: "leaveDir"; path: string; groupId: string; ino: number }
  | { kind: "writeFile"; path: string; entryId: string; sha256: string }
  | { kind: "replaceFile"; path: string; entryId: string; sha256: string; ino: number; oldSha256: string }
  | { kind: "moveFile"; from: string; to: string; entryId: string; ino: number }
  | { kind: "trashFile"; path: string; entryId: string; ino: number }
  | { kind: "recordFile"; entryId: string; record: FileRecord }
  | { kind: "forgetFile"; entryId: string }
  | { kind: "recordDir"; groupId: string; record: DirRecord }
  | { kind: "forgetDir"; groupId: string }
  | { kind: "forgetLeft"; path: string }

export interface FolderPlan {
  library: LibraryOp[]
  disk: DiskOp[]
  // True when a file changed less than a short time ago. The link looks
  // again later, because an app can still write to the file.
  unsettled: boolean
}

// The answer of a scan by the main process.
export type ScanAnswer = { ok: true; root: string; scan: DiskScan; manifest: FolderManifest | null } | { ok: false; error: string }

export interface ApplyAnswer {
  errors: string[]
}
