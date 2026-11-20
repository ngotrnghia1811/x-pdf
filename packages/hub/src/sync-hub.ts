import { randomBytes } from "node:crypto"
import type { IncomingMessage, Server as HttpServer, ServerResponse } from "node:http"
import type { Server as HttpsServer } from "node:https"
import type { Duplex } from "node:stream"
import * as decoding from "lib0/decoding"
import * as encoding from "lib0/encoding"
import WebSocket, { WebSocketServer } from "ws"
import * as awarenessProtocol from "y-protocols/awareness"
import * as syncProtocol from "y-protocols/sync"
import * as Y from "yjs"
import { goneEntries, planCleanup, rememberEntryBytes } from "./cleanup"
import { diagramBytes } from "./diagram-retention"
import { retainLibraryPictures } from "./picture-retention"
import { FileStore, MAX_FILE_BYTES } from "./file-store"
import { DIAGRAMS_ROOM, LIBRARY_ROOM, fileIdOfRoom, inkRoomName, isRoomName } from "./room-name"
import { RoomStore } from "./room-store"

// The sync hub: the Yjs rooms over a WebSocket, and the PDF bytes over HTTPS.
// Adapted from x-editor packages/hub/src/server.ts.
//
// WHY no Electron here: unit 1.3 starts this hub from the main process of the
// Electron app, and `pnpm editor` starts it from server.ts.
//
// - The socket of a room is /sync/<room>. The messages are the ones of
//   y-websocket: sync (0), awareness (1), and query awareness (3).
// - The awareness of a room carries the live stroke (Q-A 1.5). The hub only
//   passes it on and never stores it.
// - The hub keeps its own awareness state in the library room: a counter of
//   changes for each ink room and for the PDF bytes. A device sees from it
//   which closed PDFs changed, so it keeps a full copy (Q-A 1.6).

const MESSAGE_SYNC = 0
const MESSAGE_AWARENESS = 1
const MESSAGE_QUERY_AWARENESS = 3

// WHY 4400 and 4404: y-websocket does not reconnect after a code in
// 4400-4499, so a device stops asking for a bad or a deleted room.
const BAD_ROOM_CODE = 4400
export const DELETED_ROOM_CODE = 4404

const LOAD_ORIGIN = Symbol("hub-load")

export interface HubSignal {
  boot: string
  // The number of changes of each ink room since the hub started.
  ink: Record<string, number>
  // The number of PDF files that the hub stored since it started.
  files: number
}

export interface HubOptions {
  dataDir: string
  allowOrigin: (origin: string | undefined) => boolean
  maxFileBytes?: number
  // The time from a change to the write of the room file.
  saveDelayMs?: number
  // The time that a room with no device stays in memory.
  unloadGraceMs?: number
  // The age after which a room or a file that no entry names goes.
  sweepGraceMs?: number
  sweepIntervalMs?: number
  log?: (line: string) => void
}

export type OriginCheck = (origin: string | undefined) => boolean

export interface Hub {
  // Answers /files/<sha256>. Returns false for another path.
  // WHY an origin check per call: the HTTPS port and the plain port of the
  // Mac apps accept different page origins.
  handleRequest(req: IncomingMessage, res: ServerResponse, allowOrigin?: OriginCheck): boolean
  // Adds the /sync/<room> socket to a server.
  attach(server: HttpServer | HttpsServer, allowOrigin?: OriginCheck): void
  loadedRooms(): string[]
  close(): Promise<void>
}

interface Connection {
  socket: WebSocket
  clientIds: Set<number>
}

interface Room {
  name: string
  doc: Y.Doc
  awareness: awarenessProtocol.Awareness
  connections: Set<Connection>
  dirty: boolean
  saveTimer: ReturnType<typeof setTimeout> | null
  unloadTimer: ReturnType<typeof setTimeout> | null
  unloading: Promise<void> | null
  closed: boolean
}

function toBytes(data: WebSocket.RawData): Uint8Array {
  if (Buffer.isBuffer(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
  if (Array.isArray(data)) return new Uint8Array(Buffer.concat(data))
  return new Uint8Array(data)
}

function sendRaw(socket: WebSocket, bytes: Uint8Array): void {
  if (socket.readyState === WebSocket.OPEN) socket.send(bytes)
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

// The file id of each entry of a library document, with the SHA-256 that the
// entry names: its own bytes first, then its sources.
// The shape is the one of packages/editor/src/library/library-model.ts.
export function libraryEntries(doc: Y.Doc): Map<string, string[]> {
  const entries = new Map<string, string[]>()
  doc.getMap<unknown>("files").forEach((value, id) => {
    if (!(value instanceof Y.Map)) return
    const sha256 = value.get("sha256")
    const sources: unknown = value.get("sources")
    const pictures: unknown = value.get("pictures")
    const named = [typeof sha256 === "string" ? sha256 : ""]
    if (Array.isArray(sources)) for (const source of sources) if (typeof source === "string") named.push(source)
    if (Array.isArray(pictures)) for (const picture of pictures) if (typeof picture === "string") named.push(picture)
    entries.set(id, named)
  })
  return entries
}

export async function createHub(options: HubOptions): Promise<Hub> {
  const log = options.log ?? ((line: string) => console.log(`[hub] ${line}`))
  const saveDelayMs = options.saveDelayMs ?? 1000
  const unloadGraceMs = options.unloadGraceMs ?? 10_000
  const sweepGraceMs = options.sweepGraceMs ?? 10 * 60_000
  const sweepIntervalMs = options.sweepIntervalMs ?? 10 * 60_000
  const roomStore = new RoomStore(options.dataDir)
  const fileStore = new FileStore(options.dataDir, options.maxFileBytes ?? MAX_FILE_BYTES)
  const rooms = new Map<string, Room>()
  const loading = new Map<string, Promise<Room | null>>()
  const servers: WebSocketServer[] = []
  // The file ids of the entries that left the library in this run.
  const deletedIds = new Set<string>()
  const signal: HubSignal = { boot: randomBytes(4).toString("hex"), ink: {}, files: 0 }
  let signalTimer: ReturnType<typeof setTimeout> | null = null
  let closing = false
  // WHY: the hub deletes unknown rooms and files only after a device sent
  // its library in this run. Then the library of the hub holds the entries
  // of that device too.
  let deviceSentLibrary = false

  const isDeleted = (name: string): boolean => {
    const fileId = fileIdOfRoom(name)
    return fileId !== null && deletedIds.has(fileId)
  }

  function broadcast(room: Room, bytes: Uint8Array, except: unknown): void {
    for (const connection of room.connections) if (connection !== except) sendRaw(connection.socket, bytes)
  }

  function awarenessMessage(awareness: awarenessProtocol.Awareness, clientIds: number[]): Uint8Array {
    const encoder = encoding.createEncoder()
    encoding.writeVarUint(encoder, MESSAGE_AWARENESS)
    encoding.writeVarUint8Array(encoder, awarenessProtocol.encodeAwarenessUpdate(awareness, clientIds))
    return encoding.toUint8Array(encoder)
  }

  function save(room: Room): Promise<void> {
    if (room.saveTimer) clearTimeout(room.saveTimer)
    room.saveTimer = null
    if (!room.dirty || room.closed) return Promise.resolve()
    room.dirty = false
    return roomStore.write(room.name, Y.encodeStateAsUpdate(room.doc)).catch((error: unknown) => {
      // WHY retry: the devices keep their copy, but the hub must catch up.
      log(`could not write room "${room.name}": ${describe(error)}`)
      room.dirty = true
      scheduleSave(room)
    })
  }

  function scheduleSave(room: Room): void {
    room.dirty = true
    if (room.saveTimer || room.closed || closing) return
    room.saveTimer = setTimeout(() => void save(room), saveDelayMs)
  }

  function publishSignal(): void {
    if (signalTimer) return
    // WHY 250 ms: a stroke changes an ink room many times a minute. One
    // message for each change goes to every device for no gain.
    signalTimer = setTimeout(() => {
      signalTimer = null
      const library = rooms.get(LIBRARY_ROOM)
      library?.awareness.setLocalState({ hub: { ...signal, ink: { ...signal.ink } } })
    }, 250)
  }

  function discard(room: Room): void {
    room.closed = true
    if (room.saveTimer) clearTimeout(room.saveTimer)
    if (room.unloadTimer) clearTimeout(room.unloadTimer)
    room.saveTimer = null
    room.unloadTimer = null
    room.awareness.destroy()
    room.doc.destroy()
  }

  function scheduleUnload(room: Room): void {
    // WHY the diagrams room stays: the cleanup reads it to know which scene
    // bytes to keep. It must never be missing while the cleanup runs.
    if (room.name === LIBRARY_ROOM || room.name === DIAGRAMS_ROOM || closing || room.closed || room.connections.size > 0) return
    if (room.unloadTimer) clearTimeout(room.unloadTimer)
    room.unloadTimer = setTimeout(() => {
      room.unloadTimer = null
      if (room.connections.size > 0 || room.closed) return
      room.unloading = save(room).then(() => {
        room.unloading = null
        if (room.connections.size > 0 || room.closed || room.dirty) return scheduleUnload(room)
        rooms.delete(room.name)
        discard(room)
      })
    }, unloadGraceMs)
  }

  async function loadRoom(name: string): Promise<Room | null> {
    const state = await roomStore.load(name)
    if (isDeleted(name) || closing) return null
    const doc = new Y.Doc()
    if (state) Y.applyUpdate(doc, state, LOAD_ORIGIN)
    const awareness = new awarenessProtocol.Awareness(doc)
    // WHY: the hub is no device. It never shows a state in an ink room.
    awareness.setLocalState(null)
    const room: Room = { name, doc, awareness, connections: new Set(), dirty: false, saveTimer: null, unloadTimer: null, unloading: null, closed: false }
    const fileId = fileIdOfRoom(name)
    doc.on("update", (update: Uint8Array, origin: unknown) => {
      if (room.closed) return
      const encoder = encoding.createEncoder()
      encoding.writeVarUint(encoder, MESSAGE_SYNC)
      syncProtocol.writeUpdate(encoder, update)
      broadcast(room, encoding.toUint8Array(encoder), origin)
      scheduleSave(room)
      if (fileId !== null) {
        signal.ink[fileId] = (signal.ink[fileId] ?? 0) + 1
        publishSignal()
      } else if (name === LIBRARY_ROOM) {
        // WHY only the library: the diagrams room has no "files" map. The picture
        // rule would drop every retained picture of the library.
        retainLibraryPictures(doc, retainedPictures)
        rememberEntryBytes(known, libraryEntries(doc))
        scheduleCleanup()
      }
    })
    awareness.on("update", ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => {
      const changed = added.concat(updated, removed)
      if (changed.length > 0) broadcast(room, awarenessMessage(awareness, changed), origin)
    })
    rooms.set(name, room)
    return room
  }

  async function openRoom(name: string): Promise<Room | null> {
    for (;;) {
      if (isDeleted(name) || closing) return null
      const room = rooms.get(name)
      if (room) {
        if (room.unloading) {
          await room.unloading
          continue
        }
        if (room.unloadTimer) clearTimeout(room.unloadTimer)
        room.unloadTimer = null
        return room
      }
      let pending = loading.get(name)
      if (!pending) {
        pending = loadRoom(name)
        loading.set(name, pending)
        const settle = (): void => void loading.delete(name)
        pending.then(settle, settle)
      }
      return pending
    }
  }

  function joinRoom(socket: WebSocket, room: Room, buffered: WebSocket.RawData[]): void {
    const connection: Connection = { socket, clientIds: new Set() }
    room.connections.add(connection)
    const track = ({ added, updated }: { added: number[]; updated: number[] }, origin: unknown): void => {
      if (origin === connection) for (const id of added.concat(updated)) connection.clientIds.add(id)
    }
    room.awareness.on("update", track)

    const step1 = encoding.createEncoder()
    encoding.writeVarUint(step1, MESSAGE_SYNC)
    syncProtocol.writeSyncStep1(step1, room.doc)
    sendRaw(socket, encoding.toUint8Array(step1))
    const states = [...room.awareness.getStates().keys()]
    if (states.length > 0) sendRaw(socket, awarenessMessage(room.awareness, states))

    const handle = (data: WebSocket.RawData): void => {
      if (room.closed) return
      try {
        const decoder = decoding.createDecoder(toBytes(data))
        const type = decoding.readVarUint(decoder)
        if (type === MESSAGE_SYNC) {
          const encoder = encoding.createEncoder()
          encoding.writeVarUint(encoder, MESSAGE_SYNC)
          const syncType = syncProtocol.readSyncMessage(decoder, encoder, room.doc, connection)
          if (encoding.length(encoder) > 1) sendRaw(socket, encoding.toUint8Array(encoder))
          if (room.name === LIBRARY_ROOM && syncType === syncProtocol.messageYjsSyncStep2) {
            deviceSentLibrary = true
            scheduleCleanup()
          }
        } else if (type === MESSAGE_AWARENESS) {
          awarenessProtocol.applyAwarenessUpdate(room.awareness, decoding.readVarUint8Array(decoder), connection)
        } else if (type === MESSAGE_QUERY_AWARENESS) {
          sendRaw(socket, awarenessMessage(room.awareness, [...room.awareness.getStates().keys()]))
        }
      } catch (error) {
        log(`bad message in room "${room.name}": ${describe(error)}`)
        socket.close(1007, "Bad message")
      }
    }
    socket.on("message", handle)
    for (const data of buffered) handle(data)
    socket.on("close", () => {
      room.connections.delete(connection)
      room.awareness.off("update", track)
      if (!room.closed) awarenessProtocol.removeAwarenessStates(room.awareness, [...connection.clientIds], connection)
      scheduleUnload(room)
    })
  }

  function handleConnection(socket: WebSocket, name: string): void {
    socket.on("error", () => undefined)
    if (!isRoomName(name)) return socket.close(BAD_ROOM_CODE, "Bad room name")
    if (isDeleted(name)) return socket.close(DELETED_ROOM_CODE, "Room deleted")
    // WHY a buffer: the load of a room reads the disk. The first message of
    // the device (sync step 1) can arrive before the load ends.
    const buffered: WebSocket.RawData[] = []
    const keep = (data: WebSocket.RawData): void => void buffered.push(data)
    socket.on("message", keep)
    void openRoom(name).then(
      (room) => {
        socket.off("message", keep)
        if (socket.readyState !== WebSocket.OPEN) {
          if (room) scheduleUnload(room)
          return
        }
        if (!room) return socket.close(DELETED_ROOM_CODE, "Room deleted")
        joinRoom(socket, room, buffered)
      },
      (error: unknown) => {
        log(`could not open room "${name}": ${describe(error)}`)
        socket.close(1011, "The hub could not open the room")
      },
    )
  }

  // The cleanup (cleanup.ts). One run at a time.
  let known = new Map<string, string[]>()
  const retainedPictures = new Map<string, Set<string>>()
  let cleanupTimer: ReturnType<typeof setTimeout> | null = null
  let cleanupRun: Promise<void> = Promise.resolve()

  function scheduleCleanup(): void {
    if (cleanupTimer || closing) return
    cleanupTimer = setTimeout(() => {
      cleanupTimer = null
      cleanupRun = cleanupRun.then(runCleanup).catch((error: unknown) => log(`cleanup failed: ${describe(error)}`))
    }, 500)
  }

  async function runCleanup(): Promise<void> {
    const library = rooms.get(LIBRARY_ROOM)
    if (!library || closing) return
    const entries = libraryEntries(library.doc)
    const gone = goneEntries(known, entries)
    known = entries
    for (const fileId of gone.keys()) {
      deletedIds.add(fileId)
      delete signal.ink[fileId]
      const room = rooms.get(inkRoomName(fileId))
      if (room) {
        rooms.delete(room.name)
        for (const connection of room.connections) connection.socket.close(DELETED_ROOM_CODE, "Room deleted")
        discard(room)
      }
    }
    const diagrams = rooms.get(DIAGRAMS_ROOM)
    const plan = planCleanup({
      entries,
      gone,
      rooms: await roomStore.list(),
      files: await fileStore.list(),
      now: Date.now(),
      graceMs: deviceSentLibrary ? sweepGraceMs : Number.POSITIVE_INFINITY,
      // WHY read after the lists: a scene named while the lists load stays safe.
      keep: diagrams ? diagramBytes(diagrams.doc) : new Set<string>(),
    })
    for (const name of plan.rooms) {
      // WHY: a room that a device uses now is not unknown. Its entry comes.
      if (rooms.has(name)) continue
      await roomStore.remove(name)
      log(`deleted the ink room "${name}"`)
    }
    for (const sha256 of plan.files) {
      await fileStore.remove(sha256)
      log(`deleted the PDF bytes ${sha256.slice(0, 12)}`)
    }
  }

  const library = await openRoom(LIBRARY_ROOM)
  if (!library) throw new Error("The hub could not open the library.")
  if (!(await openRoom(DIAGRAMS_ROOM))) throw new Error("The hub could not open the diagrams room.")
  retainLibraryPictures(library.doc, retainedPictures)
  known = libraryEntries(library.doc)
  library.awareness.setLocalState({ hub: { ...signal, ink: {} } })
  const sweepTimer = setInterval(scheduleCleanup, sweepIntervalMs)
  sweepTimer.unref()

  function handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer, wss: WebSocketServer, allowOrigin: OriginCheck): void {
    const pathname = new URL(req.url ?? "/", "http://x").pathname
    if (!pathname.startsWith("/sync/")) return void socket.destroy()
    if (!allowOrigin(req.headers.origin)) {
      socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n")
      return
    }
    let name: string
    try {
      name = decodeURIComponent(pathname.slice("/sync/".length))
    } catch {
      name = ""
    }
    wss.handleUpgrade(req, socket, head, (ws) => handleConnection(ws, name))
  }

  return {
    handleRequest(req, res, allowOrigin = options.allowOrigin) {
      const pathname = new URL(req.url ?? "/", "http://x").pathname
      if (!pathname.startsWith("/files/")) return false
      if (!allowOrigin(req.headers.origin)) {
        req.resume()
        res.writeHead(403, { "content-type": "text/plain; charset=utf-8" })
        res.end("Forbidden\n")
        return true
      }
      return fileStore.handle(req, res, () => {
        signal.files += 1
        publishSignal()
      })
    },
    attach(server, allowOrigin = options.allowOrigin) {
      const wss = new WebSocketServer({ noServer: true })
      servers.push(wss)
      server.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => handleUpgrade(req, socket, head, wss, allowOrigin))
    },
    loadedRooms() {
      return [...rooms.keys()]
    },
    async close() {
      closing = true
      clearInterval(sweepTimer)
      if (cleanupTimer) clearTimeout(cleanupTimer)
      if (signalTimer) clearTimeout(signalTimer)
      await cleanupRun
      for (const wss of servers) {
        for (const client of wss.clients) client.terminate()
        wss.close()
      }
      await Promise.all([...loading.values()])
      const open = [...rooms.values()]
      for (const room of open) {
        if (room.saveTimer) clearTimeout(room.saveTimer)
        room.saveTimer = null
        if (room.dirty) {
          room.dirty = false
          await roomStore.write(room.name, Y.encodeStateAsUpdate(room.doc)).catch((error: unknown) => log(`could not write room "${room.name}": ${describe(error)}`))
        }
      }
      await roomStore.idle()
      for (const room of open) discard(room)
      rooms.clear()
    },
  }
}
