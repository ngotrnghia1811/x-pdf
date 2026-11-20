import "./excalidraw-assets"
import { CaptureUpdateAction, Excalidraw, MainMenu, exportToBlob, restoreElements } from "@excalidraw/excalidraw"
import "@excalidraw/excalidraw/index.css"
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types"
import type { BinaryFileData, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types"
import { createElement } from "react"
import { createRoot } from "react-dom/client"
import { sceneText } from "./diagram-model"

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
  undo(): void
  redo(): void
  setTheme(theme: "light" | "dark"): void
  destroy(): void
}

export interface MountOptions {
  scene: string
  theme: "light" | "dark"
  // Runs after each change of the canvas. The host compares the signature.
  onChange(): void
}

interface Scene {
  source: string
  elements: ExcalidrawElement[]
  files: Record<string, BinaryFileData>
  background: string
  gridSize: number | null
}

// WHY 0.55: a pen stroke of Excalidraw has the width of its pressure. The
// stylus sends no pressure (R32), and a mouse sends 0.5, which Excalidraw
// takes as "simulate the pressure" (thin and thick by speed). One value other
// than 0.5, for every pen and mouse point, makes an even width (Q-A 5.2).
export const EVEN_PRESSURE = 0.55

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

function blobBytes(blob: Blob): Promise<Uint8Array> {
  return blob.arrayBuffer().then((buffer) => new Uint8Array(buffer))
}

export async function mountDiagram(host: HTMLElement, options: MountOptions): Promise<DiagramEditor> {
  let scene = readScene(options.scene)
  let theme = options.theme
  const cleanups: (() => void)[] = []
  let rerender: () => void = () => undefined
  const ready = new Promise<ExcalidrawImperativeAPI>((resolve) => {
    const root = createRoot(host)
    const touch = navigator.maxTouchPoints > 0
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
            onChange: () => options.onChange(),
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
  window.addEventListener("pointerdown", even, true)
  window.addEventListener("pointermove", even, true)
  cleanups.push(() => {
    window.removeEventListener("pointerdown", even, true)
    window.removeEventListener("pointermove", even, true)
  })

  const api = await ready
  const current = (): ExcalidrawImperativeAPI => api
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
    undo: () => key(false),
    redo: () => key(true),
    setTheme(next) {
      if (next === theme) return
      theme = next
      rerender()
    },
    destroy() {
      for (const cleanup of cleanups.splice(0)) cleanup()
      rerender = () => undefined
    },
  }
}
