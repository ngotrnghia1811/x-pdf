import "./excalidraw-assets"
import { CaptureUpdateAction, Excalidraw, MainMenu, exportToBlob, restoreElements } from "@excalidraw/excalidraw"
import "@excalidraw/excalidraw/index.css"
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types"
import type { BinaryFileData, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types"
import { createElement } from "react"
import { createRoot } from "react-dom/client"
import { sceneText } from "./diagram-model"
import { EVEN_PRESSURE } from "./hand-line"
import { HandTools, type HandHost } from "./hand-tools"

export { EVEN_PRESSURE }

// The Excalidraw editor of a diagram. This module is the lazy chunk: it holds
// React, react-dom and Excalidraw, and the page loads it with import() only
// when a diagram opens (Q-A 2:1.5 line 10). Nothing else imports it.

export interface DiagramEditor {
  // The scene as text, in the shape of the Diagrams tab of OpenChamber.
  sceneText(): string
  // Changes when an element changes, and stays the same for a scroll or a zoom.
  signature(): string
  // Shows another scene, for example a version from another device.
  load(text: string): void
  // The PNG of the scene, like the tab makes it, or null for an empty diagram.
  picture(): Promise<Uint8Array | null>
  // The view of the canvas. The check reads it to see that a finger scrolls.
  state(): { scrollX: number; scrollY: number; zoom: number; penMode: boolean }
  undo(): void
  redo(): void
  setTheme(theme: "light" | "dark"): void
  // The toolbar changed the x-pdf tool (unit 4.9): Excalidraw gets its selection tool.
  handChanged(): void
  // The tool of Excalidraw now. With a type, it picks that tool first. The check uses it.
  excalidrawTool(type?: string): string
  // The elements of the scene as plain data, for the check.
  elements(): { id: string; type: string; isDeleted: boolean; [key: string]: unknown }[]
  // The ids of the selected elements, for the check.
  selected(): string[]
  destroy(): void
}

export interface MountOptions {
  scene: string
  theme: "light" | "dark"
  // Runs after each change of the canvas. The host compares the signature.
  onChange(): void
  // The x-pdf tools (unit 4.9).
  hand: HandHost
}

interface Scene {
  source: string
  elements: ExcalidrawElement[]
  files: Record<string, BinaryFileData>
  background: string
  gridSize: number | null
}

// The even pressure (0.55) sits in hand-line.ts. WHY here too: the pointer
// events of an Excalidraw tool get it, so a line of Excalidraw has an even width.

// The size of the picture for the agent, as in diagramScene.ts of the tab.
const PICTURE_PADDING = 24
const PICTURE_MAX_SIDE = 1568

function readScene(text: string): Scene {
  let parsed: unknown = null
  try {
    parsed = JSON.parse(text)
  } catch {
    parsed = null
  }
  const record = (typeof parsed === "object" && parsed !== null ? parsed : {}) as Record<string, unknown>
  const state = (typeof record["appState"] === "object" && record["appState"] !== null ? record["appState"] : {}) as Record<string, unknown>
  const elements = Array.isArray(record["elements"]) ? (record["elements"] as ExcalidrawElement[]) : []
  const files = (typeof record["files"] === "object" && record["files"] !== null ? record["files"] : {}) as Record<string, BinaryFileData>
  return {
    source: typeof record["source"] === "string" ? record["source"] : "oc2",
    // WHY refreshDimensions false: the scene keeps the sizes that its author saved.
    elements: restoreElements(elements, null, { refreshDimensions: false }) as ExcalidrawElement[],
    files,
    background: typeof state["viewBackgroundColor"] === "string" ? state["viewBackgroundColor"] : "#ffffff",
    gridSize: typeof state["gridSize"] === "number" ? state["gridSize"] : null,
  }
}

// One finger scrolls and two fingers zoom (Q-A 5.3 line 1). WHY our own code:
// with the pen tool and pen mode on, Excalidraw does not scroll for one finger
// and does not zoom for a pinch. The listeners sit on the host, below the root
// of the page, so FingerTaps still sees every touch first.
function touchGestures(host: HTMLElement, api: () => ExcalidrawImperativeAPI): () => void {
  const touches = new Map<number, { x: number; y: number }>()
  const down = (event: Event): void => {
    const e = event as PointerEvent
    if (e.pointerType !== "touch" || !(e.target instanceof HTMLCanvasElement) || !api().getAppState().penMode) return
    // WHY: Excalidraw must not see this touch. It would start a selection or a stroke.
    e.stopPropagation()
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY })
  }
  const move = (event: Event): void => {
    const e = event as PointerEvent
    const before = touches.get(e.pointerId)
    if (e.pointerType !== "touch" || !before) return
    e.stopPropagation()
    const state = api().getAppState()
    const other = [...touches.entries()].find(([id]) => id !== e.pointerId)?.[1]
    const now = { x: e.clientX, y: e.clientY }
    let zoom = state.zoom.value as number
    let scrollX = state.scrollX
    let scrollY = state.scrollY
    if (!other) {
      scrollX += (now.x - before.x) / zoom
      scrollY += (now.y - before.y) / zoom
    } else {
      const oldDistance = Math.hypot(before.x - other.x, before.y - other.y) || 1
      const newDistance = Math.hypot(now.x - other.x, now.y - other.y) || 1
      const oldMid = { x: (before.x + other.x) / 2, y: (before.y + other.y) / 2 }
      const newMid = { x: (now.x + other.x) / 2, y: (now.y + other.y) / 2 }
      const next = Math.min(30, Math.max(0.1, zoom * (newDistance / oldDistance)))
      // The scene point under the old middle stays under the new middle.
      // WHY the host rect: appState.offsetLeft and offsetTop follow a layout change late.
      const rect = host.getBoundingClientRect()
      const sceneX = (oldMid.x - rect.left) / zoom - scrollX
      const sceneY = (oldMid.y - rect.top) / zoom - scrollY
      scrollX = (newMid.x - rect.left) / next - sceneX
      scrollY = (newMid.y - rect.top) / next - sceneY
      zoom = next
    }
    touches.set(e.pointerId, now)
    api().updateScene({ appState: { scrollX, scrollY, zoom: { value: zoom as never } } as never })
  }
  const up = (event: Event): void => {
    const e = event as PointerEvent
    if (touches.delete(e.pointerId)) e.stopPropagation()
  }
  host.addEventListener("pointerdown", down, true)
  host.addEventListener("pointermove", move, true)
  host.addEventListener("pointerup", up, true)
  host.addEventListener("pointercancel", up, true)
  return () => {
    host.removeEventListener("pointerdown", down, true)
    host.removeEventListener("pointermove", move, true)
    host.removeEventListener("pointerup", up, true)
    host.removeEventListener("pointercancel", up, true)
  }
}

function blobBytes(blob: Blob): Promise<Uint8Array> {
  return blob.arrayBuffer().then((buffer) => new Uint8Array(buffer))
}

export async function mountDiagram(host: HTMLElement, options: MountOptions): Promise<DiagramEditor> {
  let scene = readScene(options.scene)
  let theme = options.theme
  const cleanups: (() => void)[] = []
  let rerender: () => void = () => undefined
  let hand: HandTools | null = null
  // WHY an inner element: React owns its root. The layer of the x-pdf tools sits
  // next to it in the stage, so React never removes it.
  const surface = document.createElement("div")
  surface.className = "diagram-surface"
  host.replaceChildren(surface)
  const ready = new Promise<ExcalidrawImperativeAPI>((resolve) => {
    const root = createRoot(surface)
    // WHY three tests: Safari on an iPad reports touch points, and the engines of the checks report only the touch event.
    const touch = navigator.maxTouchPoints > 0 || "ontouchstart" in window || window.matchMedia("(any-pointer: coarse)").matches
    const render = (): void =>
      root.render(
        createElement(
          Excalidraw,
          {
            initialData: {
              elements: scene.elements,
              files: scene.files,
              // WHY penMode on a touch device: a finger scrolls and zooms, and only the stylus draws (Q-A 5.3 line 1).
              appState: { viewBackgroundColor: scene.background, penMode: touch, penDetected: touch },
              scrollToContent: true,
            },
            excalidrawAPI: (value: ExcalidrawImperativeAPI) => resolve(value),
            onChange: () => {
              hand?.sawState()
              options.onChange()
            },
            theme,
            langCode: "en",
            handleKeyboardGlobally: true,
            autoFocus: true,
            // The same switches as the Diagrams tab: x-pdf has its own Save and no file dialogs.
            UIOptions: { canvasActions: { loadScene: false, saveToActiveFile: false, export: false, toggleTheme: false } },
          },
          // WHY a short menu: the default menu has links to other sites (Q-A 2:1.5 line 10: no network host).
          createElement(MainMenu, null, createElement(MainMenu.DefaultItems.ClearCanvas), createElement(MainMenu.DefaultItems.ChangeCanvasBackground)),
        ),
      )
    render()
    cleanups.push(() => root.unmount())
    rerender = render
  })

  const even = (event: Event): void => {
    const pointer = event as PointerEvent
    if (pointer.pointerType === "touch" || !(event.target instanceof Node) || !host.contains(event.target)) return
    // WHY a property on the event: Excalidraw reads event.pressure at the pointer down and at each move.
    Object.defineProperty(pointer, "pressure", { value: EVEN_PRESSURE, configurable: true })
  }
  // WHY the pointer up too: Excalidraw adds the last point of a stroke with the pressure of that event, and it is 0.
  const events = ["pointerdown", "pointermove", "pointerup"] as const
  for (const type of events) window.addEventListener(type, even, true)
  cleanups.push(() => {
    for (const type of events) window.removeEventListener(type, even, true)
  })

  const api = await ready
  const current = (): ExcalidrawImperativeAPI => api
  cleanups.push(touchGestures(host, current))
  hand = new HandTools(host, current, options.hand, theme)
  cleanups.push(() => hand?.destroy())
  const fit = (): void => void requestAnimationFrame(() => current().scrollToContent(undefined, { fitToContent: true, animate: false }))
  fit()

  function key(shift: boolean): void {
    // WHY both keys: Excalidraw reads the Command key on a Mac and the Control key elsewhere.
    document.dispatchEvent(new KeyboardEvent("keydown", { key: shift ? "Z" : "z", code: "KeyZ", metaKey: true, ctrlKey: true, shiftKey: shift, bubbles: true, cancelable: true }))
  }

  return {
    sceneText() {
      const state = current().getAppState()
      const appState: Record<string, unknown> = { viewBackgroundColor: state.viewBackgroundColor }
      if (state.gridModeEnabled) appState["gridSize"] = state.gridSize ?? scene.gridSize
      return sceneText({ type: "excalidraw", version: 2, source: scene.source, elements: current().getSceneElements(), appState, files: current().getFiles() })
    },
    signature() {
      return current()
        .getSceneElementsIncludingDeleted()
        .map((element) => `${element.id}:${element.version}`)
        .join(",")
    },
    load(text) {
      scene = readScene(text)
      const files = Object.values(scene.files)
      if (files.length > 0) current().addFiles(files)
      current().updateScene({ elements: scene.elements, appState: { viewBackgroundColor: scene.background }, captureUpdate: CaptureUpdateAction.NEVER })
      current().history.clear()
      fit()
    },
    async picture() {
      const elements = current().getSceneElements()
      if (elements.length === 0) return null
      try {
        const blob = await exportToBlob({
          elements: restoreElements(elements, null, { refreshDimensions: false }),
          files: current().getFiles(),
          // WHY a white, light picture: the agent reads it. The look of x-pdf must not change it.
          appState: { exportBackground: true, viewBackgroundColor: "#ffffff", exportWithDarkMode: false, exportScale: 1 },
          exportPadding: PICTURE_PADDING,
          maxWidthOrHeight: PICTURE_MAX_SIDE,
          mimeType: "image/png",
        })
        return await blobBytes(blob)
      } catch {
        // WHY: a failed picture never fails a save (the Diagrams tab does the same).
        return null
      }
    },
    state() {
      const state = current().getAppState()
      return { scrollX: state.scrollX, scrollY: state.scrollY, zoom: state.zoom.value, penMode: state.penMode }
    },
    undo: () => key(false),
    redo: () => key(true),
    setTheme(next) {
      if (next === theme) return
      theme = next
      hand?.setTheme(next)
      rerender()
    },
    handChanged: () => hand?.sync(),
    excalidrawTool(type) {
      if (type) current().setActiveTool({ type: type as never })
      return current().getAppState().activeTool.type as string
    },
    elements: () => current().getSceneElementsIncludingDeleted() as unknown as ReturnType<DiagramEditor["elements"]>,
    selected: () => Object.entries(current().getAppState().selectedElementIds).filter(([, on]) => on).map(([id]) => id),
    destroy() {
      for (const cleanup of cleanups.splice(0)) cleanup()
      rerender = () => undefined
    },
  }
}
