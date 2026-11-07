import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { NotOnDeviceError } from "../src/export/build-pdf"
import { InkCopyKeeper, type KeeperDeps, type KeeperFile } from "../src/export/ink-copy-keeper"

const BYTES = new Uint8Array([37, 80, 68, 70, 45])

function file(id: string, name: string, extra: Partial<KeeperFile> = {}): KeeperFile {
  return { id, name, sha256: `sha-${id}`, trashed: false, ...extra }
}

interface Setup {
  keeper: InkCopyKeeper
  files: KeeperFile[]
  writes: { path: string; bytes: Uint8Array }[]
  messages: string[]
  state: { enabled: boolean; withBytes: Set<string>; changed: Set<string>; paths: Map<string, string>; fail: Map<string, Error>; builds: string[] }
}

function setup(): Setup {
  const files = [file("a", "Alpha"), file("b", "Beta"), file("c", "Gamma")]
  const writes: Setup["writes"] = []
  const messages: string[] = []
  const state: Setup["state"] = {
    enabled: true,
    withBytes: new Set(files.map((f) => f.sha256)),
    changed: new Set(["a", "b", "c"]),
    paths: new Map([["a", "Math/Alpha.pdf"]]),
    fail: new Map(),
    builds: [],
  }
  const deps: KeeperDeps = {
    enabled: () => state.enabled,
    file: (id) => files.find((f) => f.id === id) ?? null,
    files: () => files,
    hasBytes: (sha) => state.withBytes.has(sha),
    build: async (f) => {
      state.builds.push(f.id)
      const failure = state.fail.get(f.id)
      if (failure) throw failure
      return state.changed.has(f.id) ? BYTES : null
    },
    pdfPath: (id) => state.paths.get(id) ?? null,
    write: async (path, bytes) => {
      writes.push({ path, bytes })
      return path
    },
    message: (text) => messages.push(text),
    delayMs: 5000,
  }
  return { keeper: new InkCopyKeeper(deps), files, writes, messages, state }
}

describe("Keep ink copies", () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it("writes the copy next to the PDF 5 seconds after the last change", async () => {
    const { keeper, writes } = setup()
    keeper.touch("a")
    await vi.advanceTimersByTimeAsync(4000)
    keeper.touch("a")
    await vi.advanceTimersByTimeAsync(4000)
    expect(writes).toEqual([])
    await vi.advanceTimersByTimeAsync(1100)
    expect(writes.map((w) => w.path)).toEqual(["Math/Alpha.pdf"])
  })

  it("uses the name of the PDF at the folder root when the folder link has no path", async () => {
    const { keeper, writes } = setup()
    keeper.touch("b")
    await vi.advanceTimersByTimeAsync(5100)
    expect(writes.map((w) => w.path)).toEqual(["Beta.pdf"])
  })

  it("writes nothing for a PDF that has no changes", async () => {
    const { keeper, writes, state } = setup()
    state.changed.delete("b")
    keeper.touch("b")
    await vi.advanceTimersByTimeAsync(5100)
    expect(state.builds).toEqual(["b"])
    expect(writes).toEqual([])
  })

  it("ignores a change while the switch is off", async () => {
    const { keeper, writes, state } = setup()
    state.enabled = false
    keeper.touch("a")
    await vi.advanceTimersByTimeAsync(10000)
    expect(state.builds).toEqual([])
    expect(writes).toEqual([])
  })

  it("writes nothing when the switch goes off during the wait", async () => {
    const { keeper, writes, state } = setup()
    keeper.touch("a")
    await vi.advanceTimersByTimeAsync(2000)
    state.enabled = false
    await vi.advanceTimersByTimeAsync(4000)
    expect(writes).toEqual([])
  })

  it("sweep writes the copies of all PDFs with changes, one at a time, in name order", async () => {
    const { keeper, writes, state, files } = setup()
    files.push(file("d", "Delta", { trashed: true }), file("e", "Echo"))
    state.changed.add("d")
    state.changed.add("e")
    state.withBytes.add("sha-d")
    state.withBytes.delete("sha-e")
    state.changed.delete("c")
    keeper.sweep()
    await vi.advanceTimersByTimeAsync(0)
    expect(writes.map((w) => w.path)).toEqual(["Math/Alpha.pdf", "Beta.pdf"])
    expect(state.builds).toEqual(["a", "b", "c"])
  })

  it("sweep does nothing while the switch is off", async () => {
    const { keeper, writes, state } = setup()
    state.enabled = false
    keeper.sweep()
    await vi.advanceTimersByTimeAsync(10)
    expect(writes).toEqual([])
  })

  it("clear drops the waiting copies", async () => {
    const { keeper, writes } = setup()
    keeper.touch("a")
    keeper.touch("b")
    keeper.clear()
    await vi.advanceTimersByTimeAsync(10000)
    expect(writes).toEqual([])
    expect(keeper.pending).toBe(0)
  })

  it("skips a PDF in the Trash and a PDF whose bytes are not here", async () => {
    const { keeper, writes, state, files } = setup()
    files[0] = file("a", "Alpha", { trashed: true })
    state.withBytes.delete("sha-b")
    keeper.touch("a")
    keeper.touch("b")
    keeper.touch("gone")
    await vi.advanceTimersByTimeAsync(5100)
    expect(writes).toEqual([])
    expect(state.builds).toEqual([])
  })

  it("is silent when the bytes of a joined PDF are not here yet", async () => {
    const { keeper, messages, state } = setup()
    state.fail.set("a", new NotOnDeviceError())
    keeper.touch("a")
    await vi.advanceTimersByTimeAsync(5100)
    expect(messages).toEqual([])
  })

  it("tells the user once about an error, and again after a copy works", async () => {
    const { keeper, messages, writes, state } = setup()
    state.fail.set("a", new Error("disk full"))
    keeper.touch("a")
    await vi.advanceTimersByTimeAsync(5100)
    keeper.touch("a")
    await vi.advanceTimersByTimeAsync(5100)
    expect(messages).toEqual(['x-pdf could not update the ink copy of "Alpha": disk full'])
    state.fail.clear()
    keeper.touch("a")
    await vi.advanceTimersByTimeAsync(5100)
    expect(writes).toHaveLength(1)
    state.fail.set("a", new Error("disk full"))
    keeper.touch("a")
    await vi.advanceTimersByTimeAsync(5100)
    expect(messages).toHaveLength(2)
  })
})
