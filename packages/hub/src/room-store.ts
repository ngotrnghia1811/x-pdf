import { randomBytes } from "node:crypto"
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises"
import path from "node:path"

// The Yjs rooms on disk: one file "<room>.ybin" in <data folder>/rooms.
//
// WHY one full snapshot, adapted from x-editor persistence.ts: the file holds
// the merged state of the room, so it never grows with the number of
// updates. Each write replaces it, so each write is also the compaction.
//
// WHY a temp file and a rename: a crash in the middle of a write leaves the
// old file whole. A rename on one disk replaces the file in one step.
//
// WHY one task at a time for each room: a delete must never run before a
// write ends, else the write brings the deleted room back.

export interface StoredRoom {
  name: string
  mtimeMs: number
}

export class RoomStore {
  private readonly dir: string
  private readonly tasks = new Map<string, Promise<void>>()

  constructor(dataDir: string) {
    this.dir = path.join(dataDir, "rooms")
  }

  private filePath(name: string): string {
    return path.join(this.dir, `${name}.ybin`)
  }

  private run(name: string, task: () => Promise<void>): Promise<void> {
    const previous = this.tasks.get(name) ?? Promise.resolve()
    const next = previous.then(task)
    const tail = next.catch(() => undefined)
    this.tasks.set(name, tail)
    void tail.then(() => {
      if (this.tasks.get(name) === tail) this.tasks.delete(name)
    })
    return next
  }

  // The stored state of a room, or null when the hub has none.
  async load(name: string): Promise<Uint8Array | null> {
    await (this.tasks.get(name) ?? Promise.resolve())
    try {
      return new Uint8Array(await readFile(this.filePath(name)))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null
      throw error
    }
  }

  write(name: string, state: Uint8Array): Promise<void> {
    return this.run(name, async () => {
      await mkdir(this.dir, { recursive: true })
      const temp = path.join(this.dir, `.${name}.${randomBytes(6).toString("hex")}.tmp`)
      try {
        await writeFile(temp, state)
        await rename(temp, this.filePath(name))
      } catch (error) {
        await rm(temp, { force: true })
        throw error
      }
    })
  }

  remove(name: string): Promise<void> {
    return this.run(name, () => rm(this.filePath(name), { force: true }))
  }

  // Every stored room, with the time of its last write.
  async list(): Promise<StoredRoom[]> {
    let names: string[]
    try {
      names = await readdir(this.dir)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return []
      throw error
    }
    const rooms: StoredRoom[] = []
    for (const file of names) {
      if (!file.endsWith(".ybin") || file.startsWith(".")) continue
      try {
        rooms.push({ name: file.slice(0, -".ybin".length), mtimeMs: (await stat(path.join(this.dir, file))).mtimeMs })
      } catch {
        // WHY: a delete can remove the file between the list and the stat.
      }
    }
    return rooms
  }

  // Resolves when every write and delete that started has ended.
  async idle(): Promise<void> {
    while (this.tasks.size > 0) await Promise.all(this.tasks.values())
  }
}
